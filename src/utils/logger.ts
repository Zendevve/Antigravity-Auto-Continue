import { OutputChannel, window } from 'vscode';

/**
 * Log levels for the Nova logger
 */
export enum LogLevel {
  DEBUG = 'DEBUG',
  INFO = 'INFO',
  WARN = 'WARN',
  ERROR = 'ERROR',
}

/**
 * Configuration options for the Logger
 */
export interface LoggerOptions {
  /** Enable debug log output */
  debug?: boolean;
  /** Output channel name */
  channelName?: string;
}

/**
 * Logger utility class that outputs to VS Code's OutputChannel
 */
export class Logger {
  private outputChannel: OutputChannel;
  private debugEnabled: boolean;
  private static instance: Logger | null = null;

  /**
   * Get the singleton instance of the Logger
   */
  public static getInstance(options?: LoggerOptions): Logger {
    if (!Logger.instance) {
      Logger.instance = new Logger(options);
    }
    return Logger.instance;
  }

  /**
   * Create a new Logger instance
   */
  constructor(options: LoggerOptions = {}) {
    this.debugEnabled = options.debug ?? false;
    this.outputChannel = window.createOutputChannel(
      options.channelName ?? 'Nova'
    );
  }

  /**
   * Set debug mode enabled/disabled
   */
  public setDebugEnabled(enabled: boolean): void {
    this.debugEnabled = enabled;
  }

  /**
   * Check if debug mode is enabled
   */
  public isDebugEnabled(): boolean {
    return this.debugEnabled;
  }

  /**
   * Format a log message with timestamp
   */
  private formatMessage(level: LogLevel, message: string): string {
    const timestamp = new Date().toISOString();
    return `[${level}] ${timestamp}: ${message}`;
  }

  /**
   * Log a debug message
   */
  public debug(message: string): void {
    if (this.debugEnabled) {
      const formatted = this.formatMessage(LogLevel.DEBUG, message);
      this.outputChannel.appendLine(formatted);
    }
  }

  /**
   * Log an info message
   */
  public info(message: string): void {
    const formatted = this.formatMessage(LogLevel.INFO, message);
    this.outputChannel.appendLine(formatted);
  }

  /**
   * Log a warning message
   */
  public warn(message: string): void {
    const formatted = this.formatMessage(LogLevel.WARN, message);
    this.outputChannel.appendLine(formatted);
  }

  /**
   * Log an error message
   */
  public error(message: string): void {
    const formatted = this.formatMessage(LogLevel.ERROR, message);
    this.outputChannel.appendLine(formatted);
  }

  /**
   * Log an error with stack trace
   */
  public errorWithStack(message: string, error: Error): void {
    const formatted = this.formatMessage(LogLevel.ERROR, message);
    this.outputChannel.appendLine(formatted);
    this.outputChannel.appendLine(`Stack: ${error.stack ?? error.message}`);
  }

  /**
   * Show the output channel
   */
  public show(): void {
    this.outputChannel.show();
  }

  /**
   * Hide the output channel
   */
  public hide(): void {
    this.outputChannel.hide();
  }

  /**
   * Clear the output channel
   */
  public clear(): void {
    this.outputChannel.clear();
  }

  /**
   * Dispose of the output channel
   */
  public dispose(): void {
    this.outputChannel.dispose();
    if (Logger.instance === this) {
      Logger.instance = null;
    }
  }
}

export const logger = Logger.getInstance();
