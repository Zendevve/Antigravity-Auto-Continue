import { StatusBarItem, StatusBarAlignment, window, Disposable } from 'vscode';
import { NovaMode } from '../config/settings';

/**
 * Connection state for the status bar
 */
export type ConnectionState = 'connected' | 'disconnected' | 'loop_paused' | 'quota_paused';

/**
 * Status bar state interface
 */
export interface StatusBarState {
  mode: NovaMode;
  connectionState: ConnectionState;
  port: number;
  targetCount: number;
  clicksSaved: number;
}

/**
 * Mode configuration with icon and color
 */
interface ModeConfig {
  icon: string;
  text: string;
  color: string;
}

/**
 * Connection state configuration
 */
interface ConnectionStateConfig {
  icon: string;
  text: string;
  color: string;
}

/**
 * StatusBarManager - Manages the VS Code status bar item for Nova
 *
 * Displays Nova's current mode and connection state in the status bar.
 * Clicking cycles through modes: OFF → ON → MULTI → SMART → OFF
 */
export class StatusBarManager implements Disposable {
  private statusBarItem: StatusBarItem;
  private currentMode: NovaMode = 'OFF';
  private connectionState: ConnectionState = 'disconnected';
  private port: number = 9333;
  private targetCount: number = 0;
  private clicksSaved: number = 0;
  private disposable: Disposable | null = null;

  /**
   * Mode configurations with icons and colors
   */
  private static readonly MODE_CONFIGS: Record<NovaMode, ModeConfig> = {
    OFF: { icon: '$(circle-slash)', text: 'OFF', color: 'gray' },
    ON: { icon: '$(zap)', text: 'ON', color: 'green' },
    MULTI: { icon: '$(layers)', text: 'MULTI', color: '#0078d4' },
    SMART: { icon: '$(brain)', text: 'SMART', color: '#a855f7' },
  };

  /**
   * Connection state configurations with icons and colors
   */
  private static readonly CONNECTION_STATE_CONFIGS: Record<ConnectionState, ConnectionStateConfig> = {
    connected: { icon: '', text: '', color: '' }, // Uses mode config
    disconnected: { icon: '$(warning)', text: 'NO CDP', color: '#f14c4c' },
    loop_paused: { icon: '$(debug-pause)', text: 'PAUSED', color: '#ff8c00' },
    quota_paused: { icon: '$(credit-card)', text: 'QUOTA', color: '#cca700' },
  };

  /**
   * Mode cycle order
   */
  private static readonly MODE_CYCLE: NovaMode[] = ['OFF', 'ON', 'MULTI', 'SMART'];

  /**
   * Create a new StatusBarManager
   */
  constructor() {
    this.statusBarItem = window.createStatusBarItem(
      StatusBarAlignment.Right,
      -1000 // Position to the right of other items
    );
    this.statusBarItem.command = 'nova.cycleMode';
    this.disposable = this.statusBarItem;
    this.updateDisplay();
  }

  /**
   * Update the display based on current state
   */
  private updateDisplay(): void {
    // Handle disconnected, loop_paused, and quota_paused states
    if (this.connectionState !== 'connected') {
      const stateConfig = StatusBarManager.CONNECTION_STATE_CONFIGS[this.connectionState];
      this.statusBarItem.text = `${stateConfig.icon} Nova: ${stateConfig.text}`;
      this.statusBarItem.color = stateConfig.color;
      this.statusBarItem.tooltip = this.getTooltip();
      this.statusBarItem.show();
      return;
    }

    // Connected state - show mode info
    const modeConfig = StatusBarManager.MODE_CONFIGS[this.currentMode];
    this.statusBarItem.text = `${modeConfig.icon} Nova: ${modeConfig.text}`;
    this.statusBarItem.color = modeConfig.color;
    this.statusBarItem.tooltip = this.getTooltip();
    this.statusBarItem.show();
  }

  /**
   * Generate tooltip based on current state
   */
  private getTooltip(): string {
    if (this.connectionState === 'disconnected') {
      return 'Nova: No CDP connection';
    }

    if (this.connectionState === 'loop_paused') {
      return `Nova: Loop detected - Paused (port ${this.port})`;
    }

    if (this.connectionState === 'quota_paused') {
      return `Nova: Quota limit reached - Paused (port ${this.port})`;
    }

    // Connected state
    return `Connected (port ${this.port}) · ${this.targetCount} targets · ${this.clicksSaved} clicks saved`;
  }

  /**
   * Update the status bar based on a complete state object
   * @param state The new state
   */
  public updateState(state: StatusBarState): void {
    this.currentMode = state.mode;
    this.connectionState = state.connectionState;
    this.port = state.port;
    this.targetCount = state.targetCount;
    this.clicksSaved = state.clicksSaved;
    this.updateDisplay();
  }

  /**
   * Set the current mode
   * @param mode The new mode
   */
  public setMode(mode: NovaMode): void {
    this.currentMode = mode;
    this.updateDisplay();
  }

  /**
   * Get the current mode
   */
  public getMode(): NovaMode {
    return this.currentMode;
  }

  /**
   * Set the connection state
   * @param state The new connection state
   */
  public setConnectionState(state: ConnectionState): void {
    this.connectionState = state;
    this.updateDisplay();
  }

  /**
   * Get the current connection state
   */
  public getConnectionState(): ConnectionState {
    return this.connectionState;
  }

  /**
   * Set the target count
   * @param count Number of targets
   */
  public setTargets(count: number): void {
    this.targetCount = count;
    this.updateDisplay();
  }

  /**
   * Get the current target count
   */
  public getTargets(): number {
    return this.targetCount;
  }

  /**
   * Set the clicks saved counter
   * @param count Number of clicks saved
   */
  public setClicksSaved(count: number): void {
    this.clicksSaved = count;
    this.updateDisplay();
  }

  /**
   * Get the current clicks saved count
   */
  public getClicksSaved(): number {
    return this.clicksSaved;
  }

  /**
   * Set the CDP port
   * @param port The port number
   */
  public setPort(port: number): void {
    this.port = port;
    this.updateDisplay();
  }

  /**
   * Get the current port
   */
  public getPort(): number {
    return this.port;
  }

  /**
   * Cycle to the next mode
   * @returns The new mode after cycling
   */
  public cycleMode(): NovaMode {
    const currentIndex = StatusBarManager.MODE_CYCLE.indexOf(this.currentMode);
    const nextIndex = (currentIndex + 1) % StatusBarManager.MODE_CYCLE.length;
    this.currentMode = StatusBarManager.MODE_CYCLE[nextIndex];
    this.updateDisplay();
    return this.currentMode;
  }

  /**
   * Show the status bar item
   */
  public show(): void {
    this.statusBarItem.show();
  }

  /**
   * Hide the status bar item
   */
  public hide(): void {
    this.statusBarItem.hide();
  }

  /**
   * Dispose of the status bar item
   */
  public dispose(): void {
    this.disposable?.dispose();
    this.statusBarItem.dispose();
  }
}
