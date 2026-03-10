import { Disposable } from 'vscode';
import { settings, NovaConfig } from '../config/settings';
import { logger } from '../utils/logger';

/**
 * Risk levels for command assessment
 * CRITICAL - Never auto-accept, always block
 * HIGH - Require confirmation before execution
 * MEDIUM - Warn but accept automatically
 * LOW - Silent accept
 */
export type RiskLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

/**
 * Action taken on a command after risk assessment
 */
export type CommandAction = 'accepted' | 'blocked' | 'confirmed';

/**
 * Session log entry for a command
 */
export interface SessionLogEntry {
  text: string;
  timestamp: string;
  risk: RiskLevel;
  action: CommandAction;
}

/**
 * Session statistics summary
 */
export interface SessionStats {
  totalCommands: number;
  accepted: number;
  blocked: number;
  confirmed: number;
  riskBreakdown: Record<RiskLevel, number>;
  recentCommands: SessionLogEntry[];
}

/**
 * Pattern definitions for risk assessment
 */
interface RiskPatterns {
  /** Patterns that always block (never auto-accept) */
  CRITICAL: RegExp[];
  /** Patterns that require confirmation */
  HIGH: RegExp[];
  /** Patterns that warn but accept */
  MEDIUM: RegExp[];
}

/**
 * Default CRITICAL patterns - dangerous commands that should never auto-accept
 */
const DEFAULT_CRITICAL_PATTERNS: RegExp[] = [
  /rm\s+-rf\s+\//i,                          // Recursive delete root
  /del\s+\/f\s+\/s\s+\/q/i,                  // Windows force delete
  /format\s+[a-z]:/i,                        // Drive format
  /mkfs/i,                                   // Filesystem creation
  /dd\s+if=/i,                               // Direct disk write
  />\s*\/dev\/[hs]d/i,                       // Direct device write
  /shred\s+-n/i,                             // Secure delete
  /chmod\s+-R\s+0/i,                         // Remove all permissions
  /chown\s+-R/i,                             // Recursive ownership change
  /:\(\s*:\s*\|\s*:\s*&\s*\)\s*;/i,          // Fork bomb
  /curl\s+\|\s*sh/i,                         // Pipe curl to shell
  /wget\s+.*\|\s*sh/i,                       // Pipe wget to shell
  /eval\s*\(/i,                              // Evaluate command
  /exec\s*\(/i,                              // Execute command
  /powershell.*-Command.*Remove-Item/i,     // PowerShell delete
  /Invoke-WebRequest/i,                      // PowerShell download
];

/**
 * Default HIGH risk patterns - commands requiring confirmation
 */
const DEFAULT_HIGH_PATTERNS: RegExp[] = [
  /sudo\s+rm/i,                              // Sudo delete
  /sudo\s+del/i,                             // Sudo delete Windows
  /chmod\s+777/i,                            // World-writable permissions
  /chmod\s+755.*\s+\//i,                     // System permission change
  /kill\s+-9/i,                              // Force kill
  /killall/i,                                // Kill all processes
  /pkill/i,                                  // Kill by pattern
  /reboot/i,                                 // System reboot
  /shutdown/i,                                // System shutdown
  /systemctl\s+stop/i,                       // Systemd stop
  /systemctl\s+restart/i,                    // Systemd restart
  /service\s+.*\s+stop/i,                    // Service stop
  /service\s+.*\s+restart/i,                 // Service restart
  /npm\s+i\s+-g/i,                           // Global npm install
  /npm\s+install\s+-g/i,                      // Global npm install
  /pip\s+install\s+--upgrade/i,              // Pip upgrade
  /pip3\s+install\s+--upgrade/i,             // Pip3 upgrade
  /apt-get\s+remove/i,                       // APT remove
  /apt-get\s+purge/i,                        // APT purge
  /yum\s+remove/i,                           // YUM remove
  /dnf\s+remove/i,                           // DNF remove
  /pacman\s+-R/i,                            // Pacman remove
  /docker\s+rm\s+-f/i,                       // Force docker remove
  /docker\s+rm\s+-i/i,                       // Docker remove image
  /docker\s+system\s+prune/i,               // Docker system prune
];

/**
 * Default MEDIUM risk patterns - commands that warn but auto-accept
 */
const DEFAULT_MEDIUM_PATTERNS: RegExp[] = [
  /npm\s+install/i,                          // npm install
  /npm\s+i/i,                                // npm install shorthand
  /yarn\s+add/i,                             // Yarn add
  /pip\s+install/i,                          // Pip install
  /pip3\s+install/i,                         // Pip3 install
  /git\s+push/i,                             // Git push
  /git\s+force\s+push/i,                     // Git force push
  /git\s+push\s+--force/i,                  // Git push --force
  /composer\s+update/i,                     // Composer update
  /composer\s+require/i,                    // Composer require
  /npm\s+update/i,                           // npm update
  /npm\s+upgrade/i,                          // npm upgrade
  /apt-get\s+update/i,                      // APT update
  /apt-get\s+upgrade/i,                      // APT upgrade
  /apt\s+update/i,                           // APT update
  /apt\s+upgrade/i,                          // APT upgrade
  /yum\s+update/i,                           // YUM update
  /yum\s+upgrade/i,                          // YUM upgrade
  /dnf\s+update/i,                           // DNF update
  /dnf\s+upgrade/i,                          // DNF upgrade
  /pacman\s+-Syu/i,                          // Pacman sync upgrade
  /pacman\s+-S/i,                            // Pacman sync
  /brew\s+update/i,                          // Homebrew update
  /brew\s+upgrade/i,                         // Homebrew upgrade
  /docker\s+build/i,                         // Docker build
  /docker\s+run/i,                           // Docker run
  /terraform\s+apply/i,                      // Terraform apply
  /terraform\s+destroy/i,                     // Terraform destroy
  /kubectl\s+delete/i,                       // Kubernetes delete
  /kubectl\s+apply\s+-f/i,                   // Kubernetes apply
  /helm\s+uninstall/i,                        // Helm uninstall
  /rm\s+-rf/i,                               // Recursive delete (non-root)
  /rmdir/i,                                  // Remove directory
  /del\s+/i,                                 // Windows delete
];

/**
 * Production detection patterns
 */
const PRODUCTION_PATTERNS: RegExp[] = [
  /--prod\b/i,                               // --prod flag
  /\bproduction\b/i,                         // production keyword
  /--env=prod\b/i,                           // --env=prod
  /--release\b/i,                            // --release flag
  /PROD\s*=\s*true/i,                        // PROD=true
  /NODE_ENV\s*=\s*production/i,               // NODE_ENV=production
  /ENV\s*=\s*prod\b/i,                       // ENV=prod
  /--production\b/i,                          // --production flag
];

/**
 * Command Intelligence Module
 * 4-tier risk engine for assessing command safety
 */
export class CommandIntel implements Disposable {
  private static instance: CommandIntel | null = null;

  private patterns: RiskPatterns;
  private sessionLog: SessionLogEntry[] = [];
  private readonly maxSessionEntries = 500;
  private configSubscription: Disposable | null = null;

  // Cached compiled regex patterns for user config
  private cachedBannedRegex: RegExp[] = [];

  /**
   * Get singleton instance
   */
  public static getInstance(): CommandIntel {
    if (!CommandIntel.instance) {
      CommandIntel.instance = new CommandIntel();
    }
    return CommandIntel.instance;
  }

  /**
   * Private constructor - use getInstance()
   */
  private constructor() {
    // Initialize with default patterns
    this.patterns = {
      CRITICAL: [...DEFAULT_CRITICAL_PATTERNS],
      HIGH: [...DEFAULT_HIGH_PATTERNS],
      MEDIUM: [...DEFAULT_MEDIUM_PATTERNS],
    };

    // Load user config and set up hot-reload
    this.loadUserConfig();
    this.setupConfigListener();

    logger.info('[CommandIntel] Initialized');
  }

  /**
   * Load user configuration from settings
   */
  private loadUserConfig(): void {
    const config = settings.getAll();

    // Compile user regex patterns
    this.cachedBannedRegex = this.compileRegexPatterns(config.bannedCommandsRegex);

    // Add user banned commands to CRITICAL
    const userCriticalPatterns = this.buildUserBannedPatterns(
      config.bannedCommands,
      config.bannedCommandsRegex
    );

    // Merge user patterns with defaults
    this.patterns.CRITICAL = [
      ...DEFAULT_CRITICAL_PATTERNS,
      ...userCriticalPatterns,
    ];

    logger.debug(`[CommandIntel] Loaded ${config.bannedCommands.length} banned commands and ${config.bannedCommandsRegex.length} regex patterns`);
  }

  /**
   * Build regex patterns from user banned commands
   */
  private buildUserBannedPatterns(
    bannedCommands: string[],
    bannedCommandsRegex: string[]
  ): RegExp[] {
    const patterns: RegExp[] = [];

    // Add exact string matches as escaped regex
    for (const cmd of bannedCommands) {
      if (cmd && cmd.trim()) {
        try {
          // Escape special regex characters for literal matching
          const escaped = cmd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          patterns.push(new RegExp(escaped, 'i'));
        } catch {
          // Invalid regex, skip
          logger.warn(`[CommandIntel] Invalid banned command pattern: ${cmd}`);
        }
      }
    }

    // Add compiled regex patterns
    patterns.push(...this.cachedBannedRegex);

    return patterns;
  }

  /**
   * Compile regex patterns from strings
   */
  private compileRegexPatterns(regexStrings: string[]): RegExp[] {
    const compiled: RegExp[] = [];

    for (const pattern of regexStrings) {
      if (pattern && pattern.trim()) {
        try {
          compiled.push(new RegExp(pattern, 'i'));
        } catch {
          logger.warn(`[CommandIntel] Invalid regex pattern: ${pattern}`);
        }
      }
    }

    return compiled;
  }

  /**
   * Set up listener for configuration changes (hot-reload)
   */
  private setupConfigListener(): void {
    this.configSubscription = settings.onDidChange((newConfig: NovaConfig) => {
      logger.info('[CommandIntel] Configuration changed, reloading patterns');
      this.loadUserConfig();
    });
  }

  /**
   * Assess the risk level of a command
   * Priority: CRITICAL > HIGH > MEDIUM > LOW
   */
  public assessRisk(commandText: string): RiskLevel {
    if (!commandText || !commandText.trim()) {
      return 'LOW';
    }

    // Check CRITICAL patterns first (never auto-accept)
    if (this.matchesPatterns(commandText, this.patterns.CRITICAL)) {
      return 'CRITICAL';
    }

    // Check HIGH patterns (require confirmation)
    if (this.matchesPatterns(commandText, this.patterns.HIGH)) {
      return 'HIGH';
    }

    // Check for production deployment indicators
    if (this.isProductionCommand(commandText)) {
      return 'HIGH';
    }

    // Check MEDIUM patterns (warn but accept)
    if (this.matchesPatterns(commandText, this.patterns.MEDIUM)) {
      return 'MEDIUM';
    }

    // Default to LOW (silent accept)
    return 'LOW';
  }

  /**
   * Check if command matches any of the given patterns
   */
  private matchesPatterns(commandText: string, patterns: RegExp[]): boolean {
    for (const pattern of patterns) {
      if (pattern.test(commandText)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Check if command is a production deployment command
   * Escalates risk to HIGH if production detected
   */
  private isProductionCommand(commandText: string): boolean {
    return this.matchesPatterns(commandText, PRODUCTION_PATTERNS);
  }

  /**
   * Assess command and return detailed result
   * Also logs the command to session
   */
  public assess(commandText: string): {
    risk: RiskLevel;
    shouldBlock: boolean;
    requiresConfirmation: boolean;
    isProduction: boolean;
  } {
    const risk = this.assessRisk(commandText);
    const isProduction = this.isProductionCommand(commandText);

    // Determine action based on risk level
    const shouldBlock = risk === 'CRITICAL';
    const requiresConfirmation = risk === 'HIGH' || (risk === 'MEDIUM' && isProduction);

    // Log the command
    const action: CommandAction = shouldBlock ? 'blocked' : (requiresConfirmation ? 'confirmed' : 'accepted');
    this.logCommand(commandText, risk, action);

    logger.debug(`[CommandIntel] Assessed: "${commandText.substring(0, 50)}..." -> ${risk} (block: ${shouldBlock}, confirm: ${requiresConfirmation})`);

    return {
      risk,
      shouldBlock,
      requiresConfirmation,
      isProduction,
    };
  }

  /**
   * Log a command to the session
   */
  private logCommand(text: string, risk: RiskLevel, action: CommandAction): void {
    const entry: SessionLogEntry = {
      text,
      timestamp: new Date().toISOString(),
      risk,
      action,
    };

    // Add to session log with 500-entry cap
    this.sessionLog.push(entry);

    // Trim if exceeds max
    if (this.sessionLog.length > this.maxSessionEntries) {
      this.sessionLog = this.sessionLog.slice(-this.maxSessionEntries);
    }
  }

  /**
   * Get session statistics summary
   */
  public getSessionStats(): SessionStats {
    const stats: SessionStats = {
      totalCommands: this.sessionLog.length,
      accepted: 0,
      blocked: 0,
      confirmed: 0,
      riskBreakdown: {
        CRITICAL: 0,
        HIGH: 0,
        MEDIUM: 0,
        LOW: 0,
      },
      recentCommands: [],
    };

    // Count actions and risk levels
    for (const entry of this.sessionLog) {
      switch (entry.action) {
        case 'accepted':
          stats.accepted++;
          break;
        case 'blocked':
          stats.blocked++;
          break;
        case 'confirmed':
          stats.confirmed++;
          break;
      }

      stats.riskBreakdown[entry.risk]++;
    }

    // Get last 10 commands
    stats.recentCommands = this.sessionLog.slice(-10);

    return stats;
  }

  /**
   * Clear the session log
   */
  public clearSession(): void {
    this.sessionLog = [];
    logger.info('[CommandIntel] Session cleared');
  }

  /**
   * Get current patterns (for testing/debugging)
   */
  public getPatterns(): Readonly<RiskPatterns> {
    return {
      CRITICAL: [...this.patterns.CRITICAL],
      HIGH: [...this.patterns.HIGH],
      MEDIUM: [...this.patterns.MEDIUM],
    };
  }

  /**
   * Dispose of resources
   */
  public dispose(): void {
    this.configSubscription?.dispose();
    CommandIntel.instance = null;
    logger.info('[CommandIntel] Disposed');
  }
}

/**
 * Singleton instance for easy access
 */
export const commandIntel = CommandIntel.getInstance();
