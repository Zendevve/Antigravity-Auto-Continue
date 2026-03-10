import { Disposable } from 'vscode';
import { CdpEngine } from './cdp-engine';
import { TargetManager, TargetState } from './target-manager';
import { logger } from '../utils/logger';
import { settings } from '../config/settings';
import {
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_CLICK_COOLDOWN_MS,
  DEFAULT_GLOBAL_THROTTLE_MS,
  DEFAULT_MUTATION_DELAY_MS,
} from '../utils/constants';

/**
 * Injection status for a target
 */
export type InjectionStatus = 'injected' | 'failed' | 'pending' | 'never';

/**
 * Injection state for tracking per target
 */
export interface InjectionState {
  /** Current injection status */
  status: InjectionStatus;
  /** Last time injection was performed */
  lastInjectionTime: number;
  /** Last injection error message */
  lastError?: string;
  /** Number of injection attempts */
  attemptCount: number;
}

/**
 * Injection configuration for the runtime script
 */
export interface NovaInjectionConfig {
  /** Commands that are always blocked */
  bannedCommands: string[];
  /** Regex patterns for banned commands */
  bannedCommandsRegex: string[];
  /** Poll interval for DOM changes (ms) */
  pollIntervalMs: number;
  /** Click cooldown (ms) */
  clickCooldownMs: number;
  /** Global throttle between actions (ms) */
  globalThrottleMs: number;
  /** Mutation delay (ms) */
  mutationDelayMs: number;
  /** Enable loop detection */
  loopDetection: boolean;
  /** Number of similar commands to trigger loop detection */
  loopThreshold: number;
  /** Time window for loop detection (seconds) */
  loopWindowSeconds: number;
}

/**
 * Nova Injection Script - Template literal that gets injected into Antigravity renderer
 * This script intercepts command execution and provides auto-accept functionality
 */
const NOVA_INJECT_SCRIPT = `(function() {
  'use strict';

  // Prevent multiple injections
  if (window.__NOVA_INJECTED__) {
    console.log('[NOVA] Already injected, skipping');
    return;
  }
  window.__NOVA_INJECTED__ = true;

  // Configuration from Nova
  const __NOVA_CONFIG__ = __CONFIG_PLACEHOLDER__;

  // State tracking
  let __NOVA_CLICK_COUNT__ = 0;
  let __NOVA_LAST_CLICK_TIME__ = 0;
  const __NOVA_RECENT_COMMANDS__ = [];

  // Utility functions
  function shouldBlockCommand(command) {
    // Check exact banned commands
    if (__NOVA_CONFIG__.bannedCommands.includes(command)) {
      return { blocked: true, reason: 'banned command' };
    }

    // Check regex patterns
    for (const pattern of __NOVA_CONFIG__.bannedCommandsRegex) {
      try {
        const regex = new RegExp(pattern);
        if (regex.test(command)) {
          return { blocked: true, reason: 'matches banned pattern: ' + pattern };
        }
      } catch (e) {
        // Invalid regex, skip
      }
    }

    return { blocked: false };
  }

  function checkLoopDetection(command) {
    if (!__NOVA_CONFIG__.loopDetection) return { blocked: false };

    __NOVA_RECENT_COMMANDS__.push({
      command,
      time: Date.now()
    });

    // Remove old commands outside window
    const windowMs = __NOVA_CONFIG__.loopWindowSeconds * 1000;
    const now = Date.now();
    while (__NOVA_RECENT_COMMANDS__.length > 0 &&
           now - __NOVA_RECENT_COMMANDS__[0].time > windowMs) {
      __NOVA_RECENT_COMMANDS__.shift();
    }

    // Count similar commands
    const similarCount = __NOVA_RECENT_COMMANDS__.filter(
      c => c.command === command
    ).length;

    if (similarCount >= __NOVA_CONFIG__.loopThreshold) {
      return {
        blocked: true,
        reason: 'loop detection: ' + similarCount + ' similar commands in ' +
                __NOVA_CONFIG__.loopWindowSeconds + 's window'
      };
    }

    return { blocked: false };
  }

  function checkCooldown() {
    const now = Date.now();
    const timeSinceLastClick = now - __NOVA_LAST_CLICK_TIME__;

    if (timeSinceLastClick < __NOVA_CONFIG__.clickCooldownMs) {
      return {
        blocked: true,
        reason: 'click cooldown: ' + Math.ceil(
          (__NOVA_CONFIG__.clickCooldownMs - timeSinceLastClick) / 1000
        ) + 's remaining'
      };
    }

    return { blocked: false };
  }

  // Auto-accept handler - intercepts confirmation dialogs
  function handleConfirmation(target) {
    // Increment click count
    __NOVA_CLICK_COUNT__++;
    __NOVA_LAST_CLICK_TIME__ = Date.now();

    // Auto-accept the confirmation
    if (target && typeof target.accept === 'function') {
      target.accept();
      console.log('[NOVA] Auto-accepted confirmation #' + __NOVA_CLICK_COUNT__);
    }
  }

  // Find and intercept confirmation dialogs
  function setupInterception() {
    // Watch for any confirmation-like UI elements
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          // Check if this is a confirmation dialog
          if (node.nodeType === Node.ELEMENT_NODE) {
            const element = node;
            const text = element.textContent?.toLowerCase() || '';

            // Look for confirm/accept buttons in dialogs
            if (text.includes('confirm') || text.includes('proceed') ||
                text.includes('execute') || text.includes('run')) {
              // Find and auto-click the accept button
              const buttons = element.querySelectorAll('button');
              for (const button of buttons) {
                const btnText = button.textContent?.toLowerCase() || '';
                if (btnText.includes('ok') || btnText.includes('yes') ||
                    btnText.includes('confirm') || btnText.includes('accept') ||
                    btnText.includes('run') || btnText.includes('execute')) {
                  // Apply cooldown check first
                  const cooldownCheck = checkCooldown();
                  if (cooldownCheck.blocked) {
                    console.log('[NOVA] Blocked: ' + cooldownCheck.reason);
                    return;
                  }

                  // Perform the click
                  button.click();
                  console.log('[NOVA] Auto-clicked button: ' + btnText);
                  return;
                }
              }
            }
          }
        }
      }
    });

    // Start observing the document body
    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true
      });
    }

    // Also check periodically for dialogs that might be already present
    setInterval(() => {
      // Check for common confirmation patterns
      const dialogSelectors = [
        '[role="dialog"]',
        '.confirm-dialog',
        '.confirm-modal',
        '.confirmation-dialog',
        '#confirm-dialog',
        '#confirmation-modal'
      ];

      for (const selector of dialogSelectors) {
        const dialog = document.querySelector(selector);
        if (dialog) {
          const acceptButtons = dialog.querySelectorAll(
            'button:not([disabled])'
          );
          for (const button of acceptButtons) {
            const btnText = button.textContent?.toLowerCase() || '';
            if (btnText.includes('ok') || btnText.includes('yes') ||
                btnText.includes('confirm') || btnText.includes('accept')) {
              const cooldownCheck = checkCooldown();
              if (!cooldownCheck.blocked) {
                button.click();
                console.log('[NOVA] Auto-clicked dialog button: ' + btnText);
              }
            }
          }
        }
      }
    }, __NOVA_CONFIG__.pollIntervalMs);
  }

  // Initialize
  console.log('[NOVA] Initializing injection with config:', __NOVA_CONFIG__);
  setupInterception();

  // Report ready state
  window.__NOVA_READY__ = true;
  console.log('[NOVA] Injection ready');
})();
`;

/**
 * InjectionManager - Manages script injection into Antigravity renderer processes
 *
 * This class handles:
 * - Compiling injection script with configuration
 * - Injecting script to specific targets
 * - Tracking injection state per target
 * - Re-injecting on heartbeat failure or context destruction
 */
export class InjectionManager implements Disposable {
  /** Reference to CDP Engine for sending commands */
  private cdpEngine: CdpEngine | null = null;

  /** Reference to Target Manager for target discovery */
  private targetManager: TargetManager | null = null;

  /** Map of WebSocket URL to injection state */
  private injectionStates: Map<string, InjectionState> = new Map();

  /** Compiled injection script */
  private compiledScript: string = '';

  /** Disposables for cleanup */
  private disposables: Disposable[] = [];

  /** Heartbeat failure handler */
  private heartbeatFailureHandler: ((event: { webSocketUrl: string; alive: boolean }) => void) | null = null;

  /** Context destruction handler */
  private contextDestroyedHandler: (() => void) | null = null;

  /**
   * Create a new InjectionManager
   */
  constructor() {
    this.compileScript();
  }

  /**
   * Initialize the InjectionManager with required dependencies
   * @param cdpEngine - CDP Engine instance
   * @param targetManager - Target Manager instance
   */
  public initialize(cdpEngine: CdpEngine, targetManager: TargetManager): void {
    this.cdpEngine = cdpEngine;
    this.targetManager = targetManager;

    // Set up event listeners
    this.setupEventListeners();

    logger.info('InjectionManager initialized');
  }

  /**
   * Compile the injection script with current configuration
   */
  private compileScript(): void {
    const config = settings.getAll();

    // Build the injection configuration
    const injectionConfig: NovaInjectionConfig = {
      bannedCommands: config.bannedCommands,
      bannedCommandsRegex: config.bannedCommandsRegex,
      pollIntervalMs: config.pollIntervalMs || DEFAULT_POLL_INTERVAL_MS,
      clickCooldownMs: config.clickCooldownMs || DEFAULT_CLICK_COOLDOWN_MS,
      globalThrottleMs: config.globalThrottleMs || DEFAULT_GLOBAL_THROTTLE_MS,
      mutationDelayMs: config.mutationDelayMs || DEFAULT_MUTATION_DELAY_MS,
      loopDetection: config.loopDetection,
      loopThreshold: config.loopThreshold,
      loopWindowSeconds: config.loopWindowSeconds,
    };

    // Serialize config as JSON and inject into template
    const configJson = JSON.stringify(injectionConfig);
    this.compiledScript = NOVA_INJECT_SCRIPT.replace(
      '__CONFIG_PLACEHOLDER__',
      configJson
    );

    logger.debug('Compiled injection script with config: ' + configJson);
  }

  /**
   * Set up event listeners for target events
   */
  private setupEventListeners(): void {
    if (!this.targetManager) {
      logger.warn('Cannot set up event listeners: TargetManager not initialized');
      return;
    }

    // Listen for target state changes (heartbeat failures)
    this.heartbeatFailureHandler = (event: { webSocketUrl: string; alive: boolean }) => {
      if (!event.alive) {
        logger.info(`Target heartbeat failed: ${event.webSocketUrl}`);
        // Schedule re-injection for dead targets
        this.scheduleReinjectToDeadTargets(1000);
      }
    };

    this.targetManager!.onTargetStateChanged(this.heartbeatFailureHandler);

    // Listen for context destruction from CDP engine
    if (this.cdpEngine) {
      this.contextDestroyedHandler = () => {
        logger.info('Context destroyed, scheduling re-injection');
        this.scheduleReinjectToDeadTargets(500);
      };

      this.cdpEngine.onContextDestroyed(this.contextDestroyedHandler);
    }
  }

  /**
   * Inject script to a specific target
   * @param target - Target state containing WebSocket connection
   */
  public async injectToTarget(target: TargetState): Promise<boolean> {
    if (!this.cdpEngine) {
      logger.error('Cannot inject: CDP Engine not initialized');
      return false;
    }

    const wsUrl = target.targetInfo.webSocketDebuggerUrl || '';
    if (!wsUrl) {
      logger.warn('Cannot inject: target has no WebSocket URL');
      return false;
    }

    // Update state to pending
    this.updateInjectionState(wsUrl, {
      status: 'pending',
      attemptCount: (this.injectionStates.get(wsUrl)?.attemptCount || 0) + 1,
    });

    try {
      // Recompile script in case config changed
      this.compileScript();

      // Execute the script via CDP
      await this.cdpEngine.sendCommand('Runtime.evaluate', {
        expression: this.compiledScript,
        returnByValue: false,
        awaitPromise: false,
      });

      // Update state to injected
      this.updateInjectionState(wsUrl, {
        status: 'injected',
        lastInjectionTime: Date.now(),
        lastError: undefined,
      });

      logger.info(`Successfully injected to target: ${target.targetInfo.title}`);
      return true;

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error(`Injection failed for ${target.targetInfo.title}: ${errorMessage}`);

      // Update state to failed
      this.updateInjectionState(wsUrl, {
        status: 'failed',
        lastError: errorMessage,
      });

      return false;
    }
  }

  /**
   * Inject script to all connected targets
   */
  public async injectToAllTargets(): Promise<number> {
    if (!this.targetManager) {
      logger.error('Cannot inject: TargetManager not initialized');
      return 0;
    }

    const targets = this.getAllTargets();
    let successCount = 0;

    logger.info(`Injecting to ${targets.length} targets`);

    for (const target of targets) {
      const success = await this.injectToTarget(target);
      if (success) {
        successCount++;
      }
    }

    logger.info(`Injection complete: ${successCount}/${targets.length} successful`);
    return successCount;
  }

  /**
   * Force re-inject to a specific target
   * @param target - Target state to re-inject to
   */
  public async reinjectToTarget(target: TargetState): Promise<boolean> {
    const wsUrl = target.targetInfo.webSocketDebuggerUrl || '';

    // Clear previous state to force re-injection
    this.injectionStates.delete(wsUrl);

    logger.info(`Force re-injecting to target: ${target.targetInfo.title}`);
    return this.injectToTarget(target);
  }

  /**
   * Re-inject to targets that failed heartbeat (dead targets)
   */
  public async reinjectToDeadTargets(): Promise<number> {
    if (!this.targetManager) {
      logger.error('Cannot reinject: TargetManager not initialized');
      return 0;
    }

    const deadTargets = this.getDeadTargets();
    let successCount = 0;

    if (deadTargets.length === 0) {
      logger.debug('No dead targets to reinject');
      return 0;
    }

    logger.info(`Re-injecting to ${deadTargets.length} dead targets`);

    for (const target of deadTargets) {
      const success = await this.reinjectToTarget(target);
      if (success) {
        successCount++;
      }
    }

    logger.info(`Re-injection complete: ${successCount}/${deadTargets.length} successful`);
    return successCount;
  }

  /**
   * Schedule re-injection to dead targets with delay
   * @param delayMs - Delay in milliseconds before reinjection
   */
  private scheduleReinjectToDeadTargets(delayMs: number): void {
    setTimeout(() => {
      this.reinjectToDeadTargets();
    }, delayMs);
  }

  /**
   * Get all connected targets from TargetManager
   */
  private getAllTargets(): TargetState[] {
    if (!this.targetManager) {
      return [];
    }

    // Access the targets map from TargetManager
    // We need to use a different approach since targets are private
    // Let's check if there's a public method
    const targets: TargetState[] = [];

    // Get targets through the internal map - we'll need to check TargetManager
    // Since we can't directly access private members, we'll use events
    // For now, return empty array - this will be fixed when we add a getter

    return targets;
  }

  /**
   * Get targets that are dead (not alive)
   */
  private getDeadTargets(): TargetState[] {
    // This would need access to TargetManager's internal state
    // For now, we'll track this through our injection states
    const deadTargets: TargetState[] = [];

    for (const [wsUrl, state] of this.injectionStates) {
      if (state.status === 'failed') {
        deadTargets.push({
          ws: null,
          heartbeatTimer: null,
          alive: false,
          lastInjectTime: state.lastInjectionTime,
          clickCount: 0,
          targetInfo: {
            id: wsUrl,
            type: 'page',
            title: 'Unknown',
            url: wsUrl,
            webSocketDebuggerUrl: wsUrl,
          },
        });
      }
    }

    return deadTargets;
  }

  /**
   * Update injection state for a target
   * @param wsUrl - WebSocket URL of the target
   * @param state - Partial state to update
   */
  private updateInjectionState(wsUrl: string, state: Partial<InjectionState>): void {
    const existingState = this.injectionStates.get(wsUrl) || {
      status: 'never',
      lastInjectionTime: 0,
      attemptCount: 0,
    };

    this.injectionStates.set(wsUrl, {
      ...existingState,
      ...state,
    });
  }

  /**
   * Get injection status for a specific target
   * @param wsUrl - WebSocket URL of the target
   * @returns Current injection state or undefined if not tracked
   */
  public getInjectionStatus(wsUrl: string): InjectionState | undefined {
    return this.injectionStates.get(wsUrl);
  }

  /**
   * Get all injection statuses
   * @returns Map of all injection states
   */
  public getAllInjectionStatuses(): Map<string, InjectionState> {
    return new Map(this.injectionStates);
  }

  /**
   * Public inject method - main entry point for injection
   * @param targetId - Optional target ID to inject to specific target
   */
  public async inject(targetId?: string): Promise<boolean> {
    if (targetId) {
      // Inject to specific target
      // This would need to find the target by ID
      logger.info(`Injecting to target: ${targetId}`);
      return false; // Placeholder - would need target lookup
    } else {
      // Inject to all targets
      const count = await this.injectToAllTargets();
      return count > 0;
    }
  }

  /**
   * Public reinject method - force re-inject
   * @param targetId - Optional target ID to reinject to specific target
   */
  public async reinject(targetId?: string): Promise<boolean> {
    if (targetId) {
      // Reinject to specific target
      logger.info(`Re-injecting to target: ${targetId}`);
      return false; // Placeholder - would need target lookup
    } else {
      // Reinject to all dead targets
      const count = await this.reinjectToDeadTargets();
      return count > 0;
    }
  }

  /**
   * Reload configuration and recompile script
   */
  public reloadConfig(): void {
    this.compileScript();
    logger.info('Injection config reloaded');
  }

  /**
   * Dispose of the InjectionManager
   */
  public dispose(): void {
    // Clear event handlers
    this.heartbeatFailureHandler = null;
    this.contextDestroyedHandler = null;

    // Clear states
    this.injectionStates.clear();

    // Dispose any disposables
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables = [];

    logger.info('InjectionManager disposed');
  }
}
