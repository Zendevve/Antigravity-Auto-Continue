import { Event, EventEmitter, window, Disposable } from 'vscode';
import { settings } from '../config/settings';
import { logger } from '../utils/logger';

/**
 * Quota status response from Antigravity API
 */
interface QuotaResponse {
  available?: number;
  used?: number;
  percentRemaining?: number;
  quota?: {
    available: number;
    used: number;
    total: number;
  };
  [key: string]: unknown;
}

/**
 * Quota status information
 */
export interface QuotaStatus {
  available: number;
  used: number;
  percentRemaining: number;
  lastUpdated: Date | null;
}

/**
 * Quota threshold levels
 */
export type QuotaThresholdLevel = 'info' | 'warning' | 'pause' | 'exhausted';

/**
 * QuotaWatcher Configuration Interface
 */
export interface QuotaWatcherConfig {
  /** Poll interval for quota checks (ms) */
  quotaPollIntervalMs: number;
  /** Info threshold percentage (show info notification) */
  quotaInfoThreshold: number;
  /** Warning threshold percentage (show warning notification) */
  quotaWarnThreshold: number;
  /** Pause threshold percentage (pause auto-accept) */
  quotaPauseThreshold: number;
  /** Base URL for Antigravity API */
  quotaApiBaseUrl: string;
}

/**
 * Default quota watcher configuration
 */
export const DEFAULT_QUOTA_WATCHER_CONFIG: QuotaWatcherConfig = {
  quotaPollIntervalMs: 90000, // 90 seconds
  quotaInfoThreshold: 30,
  quotaWarnThreshold: 10,
  quotaPauseThreshold: 5,
  quotaApiBaseUrl: 'http://127.0.0.1:9400',
};

/**
 * QuotaWatcher class for monitoring Antigravity's local quota
 */
export class QuotaWatcher {
  private static instance: QuotaWatcher | null = null;
  private config: QuotaWatcherConfig;
  private quotaStatus: QuotaStatus;
  private paused: boolean = false;
  private running: boolean = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private lastNotifiedLevel: QuotaThresholdLevel | null = null;
  private notificationCooldownMs: number = 60000; // 1 minute cooldown between notifications
  private lastNotificationTime: number = 0;

  // Event emitters
  private quotaLowEmitter: EventEmitter<QuotaStatus>;
  private quotaExhaustedEmitter: EventEmitter<void>;
  private statusChangeEmitter: EventEmitter<QuotaStatus>;
  private disposables: Disposable[] = [];

  /**
   * Get the singleton instance of QuotaWatcher
   */
  public static getInstance(): QuotaWatcher {
    if (!QuotaWatcher.instance) {
      QuotaWatcher.instance = new QuotaWatcher();
    }
    return QuotaWatcher.instance;
  }

  /**
   * Create a new QuotaWatcher instance
   */
  private constructor() {
    // Load config from settings or use defaults
    const novaConfig = settings.getAll();
    this.config = {
      quotaPollIntervalMs: novaConfig.quotaPollIntervalMs ?? DEFAULT_QUOTA_WATCHER_CONFIG.quotaPollIntervalMs,
      quotaInfoThreshold: DEFAULT_QUOTA_WATCHER_CONFIG.quotaInfoThreshold,
      quotaWarnThreshold: novaConfig.quotaWarnThreshold ?? DEFAULT_QUOTA_WATCHER_CONFIG.quotaWarnThreshold,
      quotaPauseThreshold: novaConfig.quotaPauseThreshold ?? DEFAULT_QUOTA_WATCHER_CONFIG.quotaPauseThreshold,
      quotaApiBaseUrl: DEFAULT_QUOTA_WATCHER_CONFIG.quotaApiBaseUrl,
    };

    // Initialize quota status
    this.quotaStatus = {
      available: 0,
      used: 0,
      percentRemaining: 100,
      lastUpdated: null,
    };

    // Initialize event emitters
    this.quotaLowEmitter = new EventEmitter<QuotaStatus>();
    this.quotaExhaustedEmitter = new EventEmitter<void>();
    this.statusChangeEmitter = new EventEmitter<QuotaStatus>();

    logger.debug(`QuotaWatcher initialized with config: ${JSON.stringify(this.config)}`);
  }

  /**
   * Event fired when quota drops below threshold
   */
  public get onQuotaLow(): Event<QuotaStatus> {
    return this.quotaLowEmitter.event;
  }

  /**
   * Event fired when quota is exhausted (0%)
   */
  public get onQuotaExhausted(): Event<void> {
    return this.quotaExhaustedEmitter.event;
  }

  /**
   * Event fired when quota status changes
   */
  public get onStatusChange(): Event<QuotaStatus> {
    return this.statusChangeEmitter.event;
  }

  /**
   * Start quota monitoring
   */
  public start(): void {
    if (this.running) {
      logger.warn('QuotaWatcher is already running');
      return;
    }

    this.running = true;
    logger.info('QuotaWatcher started');

    // Initial quota check
    this.checkQuota();

    // Start polling
    this.pollTimer = setInterval(() => {
      this.checkQuota();
    }, this.config.quotaPollIntervalMs);
  }

  /**
   * Stop quota monitoring
   */
  public stop(): void {
    if (!this.running) {
      logger.warn('QuotaWatcher is not running');
      return;
    }

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    this.running = false;
    logger.info('QuotaWatcher stopped');
  }

  /**
   * Check quota from Antigravity API
   */
  private async checkQuota(): Promise<void> {
    const endpoints = [
      'http://127.0.0.1:9400/api/quota',
      'http://localhost:9400/api/quota',
    ];

    for (const endpoint of endpoints) {
      try {
        logger.debug(`Checking quota from: ${endpoint}`);
        const response = await fetch(endpoint, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(5000), // 5 second timeout
        });

        if (response.ok) {
          const data: QuotaResponse = await response.json();
          this.processQuotaResponse(data);
          return; // Success, exit loop
        } else {
          logger.debug(`Quota endpoint ${endpoint} returned status: ${response.status}`);
        }
      } catch (error) {
        logger.debug(`Failed to fetch quota from ${endpoint}: ${error instanceof Error ? error.message : 'Unknown error'}`);
      }
    }

    // All endpoints failed
    logger.debug('All quota endpoints failed - quota server may not be available');
  }

  /**
   * Process quota response from API
   */
  private processQuotaResponse(data: QuotaResponse): void {
    // Parse percentRemaining from various response formats
    let percentRemaining = data.percentRemaining ?? 100;
    let available = data.available ?? 0;
    let used = data.used ?? 0;

    // Handle nested quota object
    if (data.quota) {
      available = data.quota.available;
      used = data.quota.used;
      if (data.quota.total > 0) {
        percentRemaining = (data.quota.available / data.quota.total) * 100;
      }
    }

    // Ensure percentRemaining is within valid range
    percentRemaining = Math.max(0, Math.min(100, percentRemaining));

    // Update status
    const oldStatus = { ...this.quotaStatus };
    this.quotaStatus = {
      available,
      used,
      percentRemaining,
      lastUpdated: new Date(),
    };

    logger.debug(`Quota updated: ${percentRemaining.toFixed(1)}% remaining (${available} available, ${used} used)`);

    // Check thresholds and trigger notifications
    this.checkThresholds();

    // Emit status change if significant change
    if (oldStatus.percentRemaining !== this.quotaStatus.percentRemaining) {
      this.statusChangeEmitter.fire(this.quotaStatus);
    }
  }

  /**
   * Check quota thresholds and trigger appropriate actions
   */
  private checkThresholds(): void {
    const percent = this.quotaStatus.percentRemaining;
    const now = Date.now();
    const timeSinceLastNotification = now - this.lastNotificationTime;

    // Check for exhausted (0%)
    if (percent <= 0) {
      this.handleExhausted();
      return;
    }

    // Determine current threshold level
    let currentLevel: QuotaThresholdLevel;
    if (percent < this.config.quotaPauseThreshold) {
      currentLevel = 'pause';
    } else if (percent < this.config.quotaWarnThreshold) {
      currentLevel = 'warning';
    } else if (percent < this.config.quotaInfoThreshold) {
      currentLevel = 'info';
    } else {
      // Quota is healthy - reset pause state if we were just in warning/info
      if (this.lastNotifiedLevel === 'info' || this.lastNotifiedLevel === 'warning') {
        this.paused = false;
      }
      this.lastNotifiedLevel = null;
      return;
    }

    // Only notify if we crossed a threshold or it's a new lower threshold
    const shouldNotify =
      this.lastNotifiedLevel === null ||
      this.getThresholdPriority(currentLevel) > this.getThresholdPriority(this.lastNotifiedLevel);

    if (shouldNotify && timeSinceLastNotification > this.notificationCooldownMs) {
      this.lastNotificationTime = now;
      this.lastNotifiedLevel = currentLevel;

      if (currentLevel === 'pause') {
        this.handlePauseThreshold();
      } else if (currentLevel === 'warning') {
        this.handleWarningThreshold();
      } else if (currentLevel === 'info') {
        this.handleInfoThreshold();
      }

      // Fire onQuotaLow event
      this.quotaLowEmitter.fire(this.quotaStatus);
    }
  }

  /**
   * Get numeric priority for threshold level (higher = more severe)
   */
  private getThresholdPriority(level: QuotaThresholdLevel): number {
    switch (level) {
      case 'exhausted': return 4;
      case 'pause': return 3;
      case 'warning': return 2;
      case 'info': return 1;
      default: return 0;
    }
  }

  /**
   * Handle info threshold (< 30%)
   */
  private handleInfoThreshold(): void {
    const message = `Quota running low: ${this.quotaStatus.percentRemaining.toFixed(1)}% remaining`;
    logger.info(message);
    window.showInformationMessage(message);
  }

  /**
   * Handle warning threshold (< 10%)
   */
  private handleWarningThreshold(): void {
    const message = `Quota warning: only ${this.quotaStatus.percentRemaining.toFixed(1)}% remaining`;
    logger.warn(message);
    window.showWarningMessage(message);
  }

  /**
   * Handle pause threshold (< 5%)
   */
  private handlePauseThreshold(): void {
    const message = `Quota critical: ${this.quotaStatus.percentRemaining.toFixed(1)}% remaining - auto-accept paused`;
    logger.warn(message);

    this.paused = true;

    // Show warning with option to continue
    window.showWarningMessage(
      message,
      'Continue Anyway',
      'View Quota Status'
    ).then(selection => {
      if (selection === 'Continue Anyway') {
        logger.info('User chose to continue despite low quota');
        this.paused = false;
      } else if (selection === 'View Quota Status') {
        this.showQuotaDialog();
      }
    });
  }

  /**
   * Handle exhausted quota (0%)
   */
  private handleExhausted(): void {
    const message = 'Quota exhausted! Auto-accept has been stopped.';
    logger.error(message);

    this.paused = true;
    this.lastNotifiedLevel = 'exhausted';

    // Show error with option to acknowledge
    window.showErrorMessage(
      message,
      'Acknowledge'
    ).then(selection => {
      if (selection === 'Acknowledge') {
        logger.info('User acknowledged quota exhaustion');
      }
    });

    // Fire onQuotaExhausted event
    this.quotaExhaustedEmitter.fire();
  }

  /**
   * Show quota status dialog
   */
  private showQuotaDialog(): void {
    const status = this.getQuotaStatus();
    const message = `Available: ${status.available}\nUsed: ${status.used}\nRemaining: ${status.percentRemaining.toFixed(1)}%`;

    window.showInformationMessage(
      `Quota Status (${status.percentRemaining.toFixed(1)}% remaining)\n\n${message}`,
      'Resume Auto-Accept',
      'Close'
    ).then(selection => {
      if (selection === 'Resume Auto-Accept') {
        this.resume();
      }
    });
  }

  /**
   * Get current quota status
   * @returns Current quota status
   */
  public getQuotaStatus(): QuotaStatus {
    return { ...this.quotaStatus };
  }

  /**
   * Check if quota watcher is paused due to threshold exceeded
   * @returns True if paused
   */
  public isPaused(): boolean {
    return this.paused;
  }

  /**
   * Manually resume after quota pause
   */
  public resume(): void {
    if (this.paused) {
      this.paused = false;
      this.lastNotifiedLevel = null;
      logger.info('QuotaWatcher resumed manually');
      window.showInformationMessage('Auto-accept resumed');
    } else {
      logger.debug('QuotaWatcher is not paused');
    }
  }

  /**
   * Check if quota watcher is running
   * @returns True if running
   */
  public isRunning(): boolean {
    return this.running;
  }

  /**
   * Get current threshold configuration
   * @returns Current threshold configuration
   */
  public getThresholds(): { info: number; warning: number; pause: number } {
    return {
      info: this.config.quotaInfoThreshold,
      warning: this.config.quotaWarnThreshold,
      pause: this.config.quotaPauseThreshold,
    };
  }

  /**
   * Update configuration (called when settings change)
   */
  public updateConfig(config: Partial<QuotaWatcherConfig>): void {
    this.config = { ...this.config, ...config };
    logger.debug(`QuotaWatcher config updated: ${JSON.stringify(this.config)}`);
  }

  /**
   * Manually trigger a quota check
   */
  public async refresh(): Promise<void> {
    await this.checkQuota();
  }

  /**
   * Dispose of the QuotaWatcher instance
   */
  public dispose(): void {
    this.stop();
    this.quotaLowEmitter.dispose();
    this.quotaExhaustedEmitter.dispose();
    this.statusChangeEmitter.dispose();
    this.disposables.forEach(d => d.dispose());
    this.disposables = [];
    QuotaWatcher.instance = null;
    logger.debug('QuotaWatcher disposed');
  }
}

/**
 * Singleton instance for easy access
 */
export const quotaWatcher = QuotaWatcher.getInstance();
