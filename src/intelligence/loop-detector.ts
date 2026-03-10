import { Event, EventEmitter } from 'vscode';
import { settings } from '../config/settings';
import { logger } from '../utils/logger';

/**
 * Types of actions that can be recorded
 */
export type LoopAction = 'accept' | 'error' | 'retry';

/**
 * Types of loop detection events
 */
export type LoopEventType = 'LOOP_DETECTED' | 'ERROR_CYCLE' | 'RAPID_FIRE';

/**
 * Result of loop detection
 */
export interface LoopDetectionResult {
  detected: boolean;
  eventType: LoopEventType | null;
  message: string;
  recommendations: string[];
}

/**
 * Status of loop detection
 */
export interface LoopStatus {
  isLooping: boolean;
  loopType: LoopEventType | null;
  actionCount: number;
  recommendations: string[];
}

/**
 * Entry in the action history
 */
interface ActionEntry {
  timestamp: number;
  action: LoopAction;
  commandText: string;
  buttonText: string;
}

/**
 * LoopDetector Configuration Interface
 */
export interface LoopDetectorConfig {
  /** Number of similar commands to trigger loop detection */
  loopThreshold: number;
  /** Time window for loop detection (seconds) */
  loopWindowSeconds: number;
  /** Number of clicks to trigger rapid-fire throttle */
  rapidFireThreshold: number;
  /** Time window for rapid-fire detection (seconds) */
  rapidFireWindowSeconds: number;
  /** Throttle interval in degraded mode (ms) */
  degradedModeIntervalMs: number;
  /** Number of error cycles to trigger detection */
  errorCycleThreshold: number;
}

/**
 * Default loop detector configuration
 */
export const DEFAULT_LOOP_DETECTOR_CONFIG: LoopDetectorConfig = {
  loopThreshold: 4,
  loopWindowSeconds: 60,
  rapidFireThreshold: 10,
  rapidFireWindowSeconds: 30,
  degradedModeIntervalMs: 5000,
  errorCycleThreshold: 3,
};

/**
 * LoopDetector class for detecting when the agent is stuck in error→retry loops
 */
export class LoopDetector {
  private static instance: LoopDetector | null = null;
  private actionHistory: ActionEntry[] = [];
  private config: LoopDetectorConfig;
  private loopEventEmitter: EventEmitter<LoopDetectionResult>;
  private isDegradedMode: boolean = false;
  private lastDegradedWarning: number = 0;
  private degradedWarningCooldownMs: number = 30000; // 30 seconds cooldown for warnings

  /**
   * Get the singleton instance of LoopDetector
   */
  public static getInstance(): LoopDetector {
    if (!LoopDetector.instance) {
      LoopDetector.instance = new LoopDetector();
    }
    return LoopDetector.instance;
  }

  /**
   * Create a new LoopDetector instance
   */
  private constructor() {
    // Load config from settings or use defaults
    const novaConfig = settings.getAll();
    this.config = {
      loopThreshold: novaConfig.loopThreshold ?? DEFAULT_LOOP_DETECTOR_CONFIG.loopThreshold,
      loopWindowSeconds: novaConfig.loopWindowSeconds ?? DEFAULT_LOOP_DETECTOR_CONFIG.loopWindowSeconds,
      rapidFireThreshold: DEFAULT_LOOP_DETECTOR_CONFIG.rapidFireThreshold,
      rapidFireWindowSeconds: DEFAULT_LOOP_DETECTOR_CONFIG.rapidFireWindowSeconds,
      degradedModeIntervalMs: DEFAULT_LOOP_DETECTOR_CONFIG.degradedModeIntervalMs,
      errorCycleThreshold: DEFAULT_LOOP_DETECTOR_CONFIG.errorCycleThreshold,
    };
    this.loopEventEmitter = new EventEmitter<LoopDetectionResult>();

    logger.debug(`LoopDetector initialized with config: ${JSON.stringify(this.config)}`);
  }

  /**
   * Event fired when a loop is detected
   */
  public get onLoopDetected(): Event<LoopDetectionResult> {
    return this.loopEventEmitter.event;
  }

  /**
   * Record an action for loop detection
   * @param action The type of action (accept, error, retry)
   * @param commandText The command text that was executed
   * @param buttonText The button text that was clicked
   * @returns Loop detection result if threshold exceeded
   */
  public record(action: LoopAction, commandText: string, buttonText: string): LoopDetectionResult {
    const now = Date.now();

    // Add the new action to history
    this.actionHistory.push({
      timestamp: now,
      action,
      commandText: commandText || '',
      buttonText: buttonText || '',
    });

    // Clean up old entries
    this.clearOldEntries();

    // Check for different types of loops
    let result: LoopDetectionResult = {
      detected: false,
      eventType: null,
      message: '',
      recommendations: [],
    };

    // Check for exact repeat detection
    const repeatResult = this.checkExactRepeat();
    if (repeatResult.detected) {
      result = repeatResult;
    }

    // Check for error-accept cycle detection
    if (!result.detected) {
      const cycleResult = this.checkErrorCycle();
      if (cycleResult.detected) {
        result = cycleResult;
      }
    }

    // Check for rapid-fire throttle
    if (!result.detected) {
      const rapidFireResult = this.checkRapidFire(now);
      if (rapidFireResult.detected) {
        result = rapidFireResult;
      }
    }

    // Emit event if loop detected
    if (result.detected && result.eventType) {
      logger.warn(`Loop detected: ${result.eventType} - ${result.message}`);
      this.loopEventEmitter.fire(result);
    }

    return result;
  }

  /**
   * Check for exact repeat detection (same commandText or buttonText 4+ times)
   */
  private checkExactRepeat(): LoopDetectionResult {
    const threshold = this.config.loopThreshold;
    const windowMs = this.config.loopWindowSeconds * 1000;
    const now = Date.now();

    // Count occurrences of each unique command/button combination
    const counts = new Map<string, number>();

    for (const entry of this.actionHistory) {
      if (now - entry.timestamp > windowMs) {
        continue;
      }

      // Create a key from commandText and buttonText
      const key = `${entry.commandText}|${entry.buttonText}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }

    // Find any key that exceeds threshold
    for (const [key, count] of counts) {
      if (count >= threshold) {
        const [commandText, buttonText] = key.split('|');
        return {
          detected: true,
          eventType: 'LOOP_DETECTED',
          message: `Same action repeated ${count} times in ${this.config.loopWindowSeconds}s: "${commandText || buttonText}"`,
          recommendations: [
            'Check if the target application is responding correctly',
            'Verify the automation script is not hitting a dead-end UI state',
            'Consider adding a delay between retries',
            'Review the acceptance criteria for this command',
          ],
        };
      }
    }

    return { detected: false, eventType: null, message: '', recommendations: [] };
  }

  /**
   * Check for error-accept cycle detection (3+ error→accept or error→retry pairs)
   */
  private checkErrorCycle(): LoopDetectionResult {
    const threshold = this.config.errorCycleThreshold;
    const windowMs = this.config.loopWindowSeconds * 1000;
    const now = Date.now();

    // Filter entries within window
    const recentEntries = this.actionHistory
      .filter(e => now - e.timestamp <= windowMs)
      .sort((a, b) => a.timestamp - b.timestamp);

    // Count error→accept and error→retry pairs
    let errorAcceptPairs = 0;
    let errorRetryPairs = 0;

    for (let i = 1; i < recentEntries.length; i++) {
      const prev = recentEntries[i - 1];
      const curr = recentEntries[i];

      if (prev.action === 'error') {
        if (curr.action === 'accept') {
          errorAcceptPairs++;
        } else if (curr.action === 'retry') {
          errorRetryPairs++;
        }
      }
    }

    if (errorAcceptPairs >= threshold) {
      return {
        detected: true,
        eventType: 'ERROR_CYCLE',
        message: `Error→Accept cycle detected ${errorAcceptPairs} times in ${this.config.loopWindowSeconds}s`,
        recommendations: [
          'The error might be intermittent - investigate root cause',
          'Check if there are permission issues with the target',
          'Verify the environment is stable before retrying',
          'Consider implementing exponential backoff',
        ],
      };
    }

    if (errorRetryPairs >= threshold) {
      return {
        detected: true,
        eventType: 'ERROR_CYCLE',
        message: `Error→Retry cycle detected ${errorRetryPairs} times in ${this.config.loopWindowSeconds}s`,
        recommendations: [
          'The target might be unavailable or in an error state',
          'Check network connectivity and service health',
          'Review logs for recurring error patterns',
          'Consider adding a longer delay before retrying',
        ],
      };
    }

    return { detected: false, eventType: null, message: '', recommendations: [] };
  }

  /**
   * Check for rapid-fire clicks (10+ clicks in 30s)
   */
  private checkRapidFire(now: number): LoopDetectionResult {
    const threshold = this.config.rapidFireThreshold;
    const windowMs = this.config.rapidFireWindowSeconds * 1000;

    // Count all accept actions within window
    const recentClicks = this.actionHistory.filter(
      e => now - e.timestamp <= windowMs && e.action === 'accept'
    ).length;

    if (recentClicks >= threshold) {
      // Enable degraded mode if not already enabled
      if (!this.isDegradedMode) {
        this.isDegradedMode = true;
        logger.warn(`Rapid-fire detected: ${recentClicks} clicks in ${this.config.rapidFireWindowSeconds}s - entering degraded mode`);
      }

      // Check if we should show warning (cooldown)
      const timeSinceLastWarning = now - this.lastDegradedWarning;
      if (timeSinceLastWarning > this.degradedWarningCooldownMs) {
        this.lastDegradedWarning = now;
        return {
          detected: true,
          eventType: 'RAPID_FIRE',
          message: `Rapid-fire clicks detected: ${recentClicks} clicks in ${this.config.rapidFireWindowSeconds}s - degraded mode enabled (1 click per ${this.config.degradedModeIntervalMs / 1000}s)`,
          recommendations: [
            'Slow down click frequency to avoid overwhelming the target',
            'Check if there are race conditions in the automation',
            'Consider batching multiple operations',
            'Degraded mode active: clicks throttled to once per 5 seconds',
          ],
        };
      }
    } else {
      // Exit degraded mode if clicks have slowed down
      if (this.isDegradedMode) {
        this.isDegradedMode = false;
        logger.info('Click frequency normalized - exiting degraded mode');
      }
    }

    return { detected: false, eventType: null, message: '', recommendations: [] };
  }

  /**
   * Clear old entries from the action history
   */
  public clearOldEntries(): void {
    const windowMs = Math.max(
      this.config.loopWindowSeconds,
      this.config.rapidFireWindowSeconds
    ) * 1000;
    const cutoff = Date.now() - windowMs;

    this.actionHistory = this.actionHistory.filter(e => e.timestamp > cutoff);
  }

  /**
   * Get the current loop status
   * @returns Current loop detection status
   */
  public getLoopStatus(): LoopStatus {
    this.clearOldEntries();

    const now = Date.now();
    const windowMs = this.config.loopWindowSeconds * 1000;
    const rapidFireWindowMs = this.config.rapidFireWindowSeconds * 1000;

    // Count actions in current windows
    const loopWindowActions = this.actionHistory.filter(
      e => now - e.timestamp <= windowMs
    ).length;

    const rapidFireWindowActions = this.actionHistory.filter(
      e => now - e.timestamp <= rapidFireWindowMs && e.action === 'accept'
    ).length;

    // Determine if we're in a looping state
    const repeatResult = this.checkExactRepeat();
    const cycleResult = this.checkErrorCycle();

    let isLooping = false;
    let loopType: LoopEventType | null = null;

    if (repeatResult.detected) {
      isLooping = true;
      loopType = 'LOOP_DETECTED';
    } else if (cycleResult.detected) {
      isLooping = true;
      loopType = 'ERROR_CYCLE';
    }

    const recommendations: string[] = [];
    if (isLooping) {
      if (repeatResult.detected) {
        recommendations.push(...repeatResult.recommendations);
      }
      if (cycleResult.detected) {
        recommendations.push(...cycleResult.recommendations);
      }
    }

    // Add recommendation for degraded mode
    if (this.isDegradedMode) {
      recommendations.push(`Degraded mode active: clicks limited to once per ${this.config.degradedModeIntervalMs / 1000}s`);
    }

    return {
      isLooping,
      loopType,
      actionCount: Math.max(loopWindowActions, rapidFireWindowActions),
      recommendations: [...new Set(recommendations)], // Remove duplicates
    };
  }

  /**
   * Check if degraded mode is active (throttled due to rapid clicks)
   * @returns True if in degraded mode
   */
  public isInDegradedMode(): boolean {
    return this.isDegradedMode;
  }

  /**
   * Get the throttled click interval when in degraded mode
   * @returns Throttle interval in milliseconds
   */
  public getDegradedModeInterval(): number {
    return this.config.degradedModeIntervalMs;
  }

  /**
   * Clear all recorded history
   */
  public clear(): void {
    this.actionHistory = [];
    this.isDegradedMode = false;
    logger.debug('LoopDetector history cleared');
  }

  /**
   * Update configuration (called when settings change)
   */
  public updateConfig(config: Partial<LoopDetectorConfig>): void {
    this.config = { ...this.config, ...config };
    logger.debug(`LoopDetector config updated: ${JSON.stringify(this.config)}`);
  }

  /**
   * Dispose of the LoopDetector instance
   */
  public dispose(): void {
    this.loopEventEmitter.dispose();
    this.actionHistory = [];
    LoopDetector.instance = null;
  }
}

/**
 * Singleton instance for easy access
 */
export const loopDetector = LoopDetector.getInstance();
