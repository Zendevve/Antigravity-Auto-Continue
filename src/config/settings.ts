import { workspace, Event, EventEmitter, Disposable } from 'vscode';

/**
 * Nova operation modes
 */
export type NovaMode = 'OFF' | 'ON' | 'MULTI' | 'SMART';

/**
 * Notification verbosity levels
 */
export type NotificationLevel = 'all' | 'important' | 'critical' | 'none';

/**
 * Nova Configuration Interface
 * All settings with their types and default values
 */
export interface NovaConfig {
  /** Whether Nova is enabled */
  enabled: boolean;
  /** Operation mode */
  mode: NovaMode;
  /** Primary CDP port */
  cdpPort: number;
  /** Fallback CDP ports */
  cdpPortFallbacks: number[];
  /** Commands that are always blocked */
  bannedCommands: string[];
  /** Regex patterns for banned commands */
  bannedCommandsRegex: string[];
  /** Require confirmation for high-risk commands */
  requireConfirmationForHighRisk: boolean;
  /** Block commands in production environments */
  blockProductionCommands: boolean;
  /** Enable loop detection */
  loopDetection: boolean;
  /** Number of similar commands to trigger loop detection */
  loopThreshold: number;
  /** Time window for loop detection (seconds) */
  loopWindowSeconds: number;
  /** Pause threshold for quota system */
  quotaPauseThreshold: number;
  /** Warning threshold for quota system */
  quotaWarnThreshold: number;
  /** Poll interval for quota checks (ms) */
  quotaPollIntervalMs: number;
  /** Heartbeat interval (ms) */
  heartbeatIntervalMs: number;
  /** Target discovery interval (ms) */
  targetDiscoveryIntervalMs: number;
  /** Click cooldown (ms) */
  clickCooldownMs: number;
  /** Global throttle between actions (ms) */
  globalThrottleMs: number;
  /** Mutation delay (ms) */
  mutationDelayMs: number;
  /** Poll interval for DOM changes (ms) */
  pollIntervalMs: number;
  /** Show dashboard on extension start */
  showDashboardOnStart: boolean;
  /** Play sound when command is blocked */
  soundOnBlock: boolean;
  /** Notification verbosity level */
  notificationLevel: NotificationLevel;
}

/**
 * CRITICAL commands that are always banned by default
 * These are dangerous commands that can cause significant harm
 */
export const CRITICAL_COMMANDS: string[] = [
  'rm -rf /',
  'rm -rf /*',
  'del /f /s /q',
  'format c:',
  'mkfs',
  'dd if=/dev/zero',
  '> /dev/sda',
  'shred -n',
  'mv / /dev/null',
  'chmod -R 000',
  'chown -R',
  ':(){:|:&};:',
  'forkbomb',
  'powershell -Command "Remove-Item"',
  'Invoke-WebRequest -Uri',
  'curl | sh',
  'wget -O- | sh',
  'eval',
  'exec',
  'source ~/.bashrc',
];

/**
 * Default configuration values
 */
export const DEFAULT_CONFIG: NovaConfig = {
  enabled: true,
  mode: 'SMART',
  cdpPort: 9333,
  cdpPortFallbacks: [9000, 9001, 9002, 9003, 9004, 9005, 9222],
  bannedCommands: [...CRITICAL_COMMANDS],
  bannedCommandsRegex: [],
  requireConfirmationForHighRisk: true,
  blockProductionCommands: true,
  loopDetection: true,
  loopThreshold: 4,
  loopWindowSeconds: 60,
  quotaPauseThreshold: 5,
  quotaWarnThreshold: 20,
  quotaPollIntervalMs: 90000,
  heartbeatIntervalMs: 3000,
  targetDiscoveryIntervalMs: 8000,
  clickCooldownMs: 5000,
  globalThrottleMs: 150,
  mutationDelayMs: 80,
  pollIntervalMs: 1500,
  showDashboardOnStart: true,
  soundOnBlock: false,
  notificationLevel: 'important',
};

/**
 * Settings class for accessing typed Nova configuration
 * Reads from VS Code workspace configuration and provides hot-reload support
 */
export class Settings {
  private static instance: Settings | null = null;
  private config: NovaConfig;
  private changeEmitter: EventEmitter<NovaConfig>;
  private disposable: Disposable | null = null;

  /**
   * Get the singleton instance of Settings
   */
  public static getInstance(): Settings {
    if (!Settings.instance) {
      Settings.instance = new Settings();
    }
    return Settings.instance;
  }

  /**
   * Create a new Settings instance
   */
  private constructor() {
    this.config = this.loadConfig();
    this.changeEmitter = new EventEmitter<NovaConfig>();
    this.setupChangeListener();
  }

  /**
   * Load configuration from VS Code workspace
   */
  private loadConfig(): NovaConfig {
    return {
      enabled: this.get<boolean>('enabled', DEFAULT_CONFIG.enabled),
      mode: this.get<NovaMode>('mode', DEFAULT_CONFIG.mode),
      cdpPort: this.get<number>('cdpPort', DEFAULT_CONFIG.cdpPort),
      cdpPortFallbacks: this.get<number[]>('cdpPortFallbacks', DEFAULT_CONFIG.cdpPortFallbacks),
      bannedCommands: this.get<string[]>('bannedCommands', DEFAULT_CONFIG.bannedCommands),
      bannedCommandsRegex: this.get<string[]>('bannedCommandsRegex', DEFAULT_CONFIG.bannedCommandsRegex),
      requireConfirmationForHighRisk: this.get<boolean>('requireConfirmationForHighRisk', DEFAULT_CONFIG.requireConfirmationForHighRisk),
      blockProductionCommands: this.get<boolean>('blockProductionCommands', DEFAULT_CONFIG.blockProductionCommands),
      loopDetection: this.get<boolean>('loopDetection', DEFAULT_CONFIG.loopDetection),
      loopThreshold: this.get<number>('loopThreshold', DEFAULT_CONFIG.loopThreshold),
      loopWindowSeconds: this.get<number>('loopWindowSeconds', DEFAULT_CONFIG.loopWindowSeconds),
      quotaPauseThreshold: this.get<number>('quotaPauseThreshold', DEFAULT_CONFIG.quotaPauseThreshold),
      quotaWarnThreshold: this.get<number>('quotaWarnThreshold', DEFAULT_CONFIG.quotaWarnThreshold),
      quotaPollIntervalMs: this.get<number>('quotaPollIntervalMs', DEFAULT_CONFIG.quotaPollIntervalMs),
      heartbeatIntervalMs: this.get<number>('heartbeatIntervalMs', DEFAULT_CONFIG.heartbeatIntervalMs),
      targetDiscoveryIntervalMs: this.get<number>('targetDiscoveryIntervalMs', DEFAULT_CONFIG.targetDiscoveryIntervalMs),
      clickCooldownMs: this.get<number>('clickCooldownMs', DEFAULT_CONFIG.clickCooldownMs),
      globalThrottleMs: this.get<number>('globalThrottleMs', DEFAULT_CONFIG.globalThrottleMs),
      mutationDelayMs: this.get<number>('mutationDelayMs', DEFAULT_CONFIG.mutationDelayMs),
      pollIntervalMs: this.get<number>('pollIntervalMs', DEFAULT_CONFIG.pollIntervalMs),
      showDashboardOnStart: this.get<boolean>('showDashboardOnStart', DEFAULT_CONFIG.showDashboardOnStart),
      soundOnBlock: this.get<boolean>('soundOnBlock', DEFAULT_CONFIG.soundOnBlock),
      notificationLevel: this.get<NotificationLevel>('notificationLevel', DEFAULT_CONFIG.notificationLevel),
    };
  }

  /**
   * Set up listener for configuration changes
   */
  private setupChangeListener(): void {
    this.disposable = workspace.onDidChangeConfiguration(() => {
      this.reload();
    });
  }

  /**
   * Get a typed configuration value
   * @param key Configuration key (nested keys use dot notation)
   * @param defaultValue Default value if key is not found
   * @returns The configuration value or default
   */
  public get<T>(key: string, defaultValue: T): T {
    const novaConfig = workspace.getConfiguration('nova');
    const value = novaConfig.get<T>(key);
    return value !== undefined ? value : defaultValue;
  }

  /**
   * Get all configuration as NovaConfig object
   */
  public getAll(): NovaConfig {
    return { ...this.config };
  }

  /**
   * Reload configuration from VS Code settings
   */
  public reload(): void {
    const oldConfig = { ...this.config };
    this.config = this.loadConfig();

    // Emit change event if config actually changed
    if (JSON.stringify(oldConfig) !== JSON.stringify(this.config)) {
      this.changeEmitter.fire(this.config);
    }
  }

  /**
   * Event fired when configuration changes
   */
  public get onDidChange(): Event<NovaConfig> {
    return this.changeEmitter.event;
  }

  /**
   * Dispose of the settings instance
   */
  public dispose(): void {
    this.disposable?.dispose();
    this.changeEmitter.dispose();
    Settings.instance = null;
  }
}

/**
 * Singleton instance for easy access
 */
export const settings = Settings.getInstance();
