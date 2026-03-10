import { Event, EventEmitter, Disposable } from 'vscode';
import WebSocket from 'ws';
import * as http from 'http';
import { CdpTarget, CdpMessage, CdpEvent } from './cdp-engine';
import { logger } from '../utils/logger';
import { DEFAULT_CDP_PORT, DEFAULT_HEARTBEAT_INTERVAL_MS, DEFAULT_TARGET_DISCOVERY_INTERVAL_MS } from '../utils/constants';

/**
 * Target state for tracking individual target lifecycle
 */
export interface TargetState {
  /** WebSocket connection to the target */
  ws: WebSocket | null;
  /** Heartbeat timer for this target */
  heartbeatTimer: NodeJS.Timeout | null;
  /** Whether this target is alive/connected */
  alive: boolean;
  /** Last time injection was performed on this target */
  lastInjectTime: number;
  /** Number of clicks performed on this target */
  clickCount: number;
  /** Target information from CDP */
  targetInfo: CdpTarget;
}

/**
 * Event emitted when a target is added
 */
export interface TargetAddedEvent {
  targetInfo: CdpTarget;
  webSocketUrl: string;
}

/**
 * Event emitted when a target is removed
 */
export interface TargetRemovedEvent {
  targetInfo: CdpTarget;
  webSocketUrl: string;
}

/**
 * Event emitted when target state changes
 */
export interface TargetStateChangedEvent {
  webSocketUrl: string;
  alive: boolean;
}

/**
 * TargetManager - Manages multi-target lifecycle for multiple Antigravity windows
 *
 * This class handles:
 * - Discovery of CDP targets via HTTP /json endpoint
 * - WebSocket connection management per target
 * - Continuous target discovery with cleanup
 * - Per-target state management (alive status, injection time, click count)
 * - Independent heartbeat per target
 */
export class TargetManager implements Disposable {
  /** Map of WebSocket URL to target state */
  private targets: Map<string, TargetState> = new Map();

  /** CDP port used for target discovery */
  private port: number = DEFAULT_CDP_PORT;

  /** Discovery interval timer */
  private discoveryTimer: NodeJS.Timeout | null = null;

  /** Interval duration for target discovery (default 8s) */
  private discoveryInterval: number = DEFAULT_TARGET_DISCOVERY_INTERVAL_MS;

  /** Heartbeat interval duration (default 3s) */
  private heartbeatInterval: number = DEFAULT_HEARTBEAT_INTERVAL_MS;

  /** Whether discovery is running */
  private isDiscovering: boolean = false;

  /** Message ID counter for CDP commands */
  private messageId: number = 0;

  /** Pending CDP requests */
  private pendingRequests: Map<number, { resolve: (value: unknown) => void; reject: (reason: unknown) => void }> = new Map();

  /** Event emitter for target additions */
  private targetAddedEmitter: EventEmitter<TargetAddedEvent> = new EventEmitter<TargetAddedEvent>();

  /** Event emitter for target removals */
  private targetRemovedEmitter: EventEmitter<TargetRemovedEvent> = new EventEmitter<TargetRemovedEvent>();

  /** Event emitter for target state changes */
  private targetStateChangedEmitter: EventEmitter<TargetStateChangedEvent> = new EventEmitter<TargetStateChangedEvent>();

  /** Event emitter for CDP events */
  private eventEmitter: EventEmitter<CdpEvent> = new EventEmitter<CdpEvent>();

  /**
   * Get event for target additions
   */
  public get onTargetAdded(): Event<TargetAddedEvent> {
    return this.targetAddedEmitter.event;
  }

  /**
   * Get event for target removals
   */
  public get onTargetRemoved(): Event<TargetRemovedEvent> {
    return this.targetRemovedEmitter.event;
  }

  /**
   * Get event for target state changes
   */
  public get onTargetStateChanged(): Event<TargetStateChangedEvent> {
    return this.targetStateChangedEmitter.event;
  }

  /**
   * Get event for CDP events
   */
  public get onEvent(): Event<CdpEvent> {
    return this.eventEmitter.event;
  }

  /**
   * Set the CDP port for target discovery
   */
  public setPort(port: number): void {
    this.port = port;
  }

  /**
   * Set the discovery interval
   */
  public setDiscoveryInterval(interval: number): void {
    this.discoveryInterval = interval;
  }

  /**
   * Set the heartbeat interval
   */
  public setHeartbeatInterval(interval: number): void {
    this.heartbeatInterval = interval;
  }

  /**
   * Start continuous target discovery
   */
  public startDiscovery(): void {
    if (this.isDiscovering) {
      logger.warn('Target discovery already running');
      return;
    }

    this.isDiscovering = true;
    logger.info('Starting target discovery');

    // Perform initial discovery
    this.discoverTargets();

    // Set up continuous discovery
    this.discoveryTimer = setInterval(() => {
      this.discoverTargets();
    }, this.discoveryInterval);

    logger.info(`Target discovery started with ${this.discoveryInterval}ms interval`);
  }

  /**
   * Stop continuous target discovery
   */
  public stopDiscovery(): void {
    if (!this.isDiscovering) {
      return;
    }

    this.isDiscovering = false;

    if (this.discoveryTimer) {
      clearInterval(this.discoveryTimer);
      this.discoveryTimer = null;
    }

    logger.info('Target discovery stopped');
  }

  /**
   * Discover all CDP targets via HTTP /json endpoint
   */
  private async discoverTargets(): Promise<void> {
    try {
      const targets = await this.fetchTargets();

      // Get current WebSocket URLs
      const currentUrls = new Set(this.targets.keys());
      const newUrls = new Set<string>();

      // Process each target
      for (const target of targets) {
        if (target.type !== 'page') {
          continue;
        }

        if (!target.webSocketDebuggerUrl) {
          logger.debug(`Target has no Web ${target.id}Socket URL`);
          continue;
        }

        // Normalize WebSocket URL
        const wsUrl = this.normalizeWebSocketUrl(target.webSocketDebuggerUrl);
        newUrls.add(wsUrl);

        // Connect to new targets
        if (!currentUrls.has(wsUrl)) {
          logger.info(`New target discovered: ${target.title} (${target.url})`);
          await this.connectToTarget(target, wsUrl);
        } else {
          // Update existing target info (title/URL may have changed)
          const existingState = this.targets.get(wsUrl);
          if (existingState) {
            const infoChanged = existingState.targetInfo.title !== target.title ||
              existingState.targetInfo.url !== target.url;
            if (infoChanged) {
              logger.debug(`Target info changed: ${target.title} (${target.url})`);
              existingState.targetInfo = target;
            }
          }
        }
      }

      // Clean up dead targets
      for (const [wsUrl, state] of this.targets) {
        if (!newUrls.has(wsUrl)) {
          logger.info(`Target removed: ${state.targetInfo.title}`);
          await this.disconnectTarget(wsUrl);
        }
      }

    } catch (error) {
      logger.error(`Target discovery failed: ${error}`);
    }
  }

  /**
   * Fetch targets from CDP HTTP endpoint
   */
  private async fetchTargets(): Promise<CdpTarget[]> {
    return new Promise((resolve, _reject) => {
      const url = `http://127.0.0.1:${this.port}/json`;

      const req = http.get(url, (res: http.IncomingMessage) => {
        if (res.statusCode === 200) {
          let data = '';
          res.on('data', (chunk: string) => { data += chunk; });
          res.on('end', () => {
            try {
              const targets = JSON.parse(data) as CdpTarget[];
              resolve(targets);
            } catch (e) {
              logger.error(`Failed to parse target list: ${e}`);
              resolve([]);
            }
          });
        } else {
          logger.warn(`Target discovery HTTP error: ${res.statusCode}`);
          resolve([]);
        }
      });

      req.on('error', (error) => {
        logger.debug(`Target discovery request failed: ${error.message}`);
        resolve([]);
      });

      req.setTimeout(3000, () => {
        req.destroy();
        resolve([]);
      });
    });
  }

  /**
   * Normalize WebSocket URL to consistent format
   */
  private normalizeWebSocketUrl(url: string): string {
    // Remove trailing slashes and normalize
    return url.replace(/\/$/, '');
  }

  /**
   * Connect to a CDP target
   */
  private async connectToTarget(target: CdpTarget, wsUrl: string): Promise<void> {
    try {
      const state: TargetState = {
        ws: null,
        heartbeatTimer: null,
        alive: false,
        lastInjectTime: 0,
        clickCount: 0,
        targetInfo: target
      };

      this.targets.set(wsUrl, state);

      // Establish WebSocket connection
      const connected = await this.establishConnection(wsUrl, state);

      if (connected) {
        state.alive = true;

        // Emit target added event
        this.targetAddedEmitter.fire({
          targetInfo: target,
          webSocketUrl: wsUrl
        });

        // Emit state changed event
        this.targetStateChangedEmitter.fire({
          webSocketUrl: wsUrl,
          alive: true
        });

        // Start heartbeat for this target
        this.startTargetHeartbeat(wsUrl, state);

        logger.info(`Connected to target: ${target.title}`);
      } else {
        this.targets.delete(wsUrl);
      }

    } catch (error) {
      logger.error(`Failed to connect to target ${target.title}: ${error}`);
      this.targets.delete(wsUrl);
    }
  }

  /**
   * Establish WebSocket connection to a target
   */
  private async establishConnection(wsUrl: string, state: TargetState): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        // Ensure URL has proper protocol
        const normalizedUrl = wsUrl.startsWith('ws://') || wsUrl.startsWith('wss://')
          ? wsUrl
          : `ws://${wsUrl}`;

        state.ws = new WebSocket(normalizedUrl);

        state.ws.on('open', () => {
          logger.debug(`WebSocket connected: ${wsUrl}`);
          resolve(true);
        });

        state.ws.on('message', (data: WebSocket.Data) => {
          try {
            const message = JSON.parse(data.toString()) as CdpMessage;
            this.handleMessage(wsUrl, message);
          } catch (e) {
            logger.debug(`Failed to parse message: ${e}`);
          }
        });

        state.ws.on('close', () => {
          logger.debug(`WebSocket closed: ${wsUrl}`);
          this.handleDisconnection(wsUrl);
        });

        state.ws.on('error', (error: Error) => {
          logger.debug(`WebSocket error on ${wsUrl}: ${error.message}`);
          // Don't resolve false here as 'close' will be called
        });

        // Timeout for connection
        setTimeout(() => {
          if (state.ws && state.ws.readyState === WebSocket.CONNECTING) {
            state.ws.close();
            resolve(false);
          }
        }, 5000);

      } catch (error) {
        logger.error(`Connection establishment failed: ${error}`);
        resolve(false);
      }
    });
  }

  /**
   * Handle incoming CDP message
   */
  private handleMessage(wsUrl: string, message: CdpMessage): void {
    const state = this.targets.get(wsUrl);
    if (!state) return;

    // Handle response
    if (message.id !== undefined) {
      const pending = this.pendingRequests.get(message.id);
      if (pending) {
        this.pendingRequests.delete(message.id);
        if (message.error) {
          pending.reject(new Error(message.error.message));
        } else {
          pending.resolve(message.result);
        }
      }
    } else if (message.method) {
      // Handle event
      const event: CdpEvent = {
        method: message.method,
        params: message.params || {}
      };
      this.eventEmitter.fire(event);
    }
  }

  /**
   * Handle WebSocket disconnection
   */
  private handleDisconnection(wsUrl: string): void {
    const state = this.targets.get(wsUrl);
    if (!state) return;

    // Stop heartbeat
    if (state.heartbeatTimer) {
      clearInterval(state.heartbeatTimer);
      state.heartbeatTimer = null;
    }

    // Update state
    const wasAlive = state.alive;
    state.alive = false;
    state.ws = null;

    // Emit state changed event
    if (wasAlive) {
      this.targetStateChangedEmitter.fire({
        webSocketUrl: wsUrl,
        alive: false
      });
    }

    logger.debug(`Target disconnected: ${wsUrl}`);
  }

  /**
   * Disconnect and remove a target
   */
  private async disconnectTarget(wsUrl: string): Promise<void> {
    const state = this.targets.get(wsUrl);
    if (!state) return;

    // Stop heartbeat
    if (state.heartbeatTimer) {
      clearInterval(state.heartbeatTimer);
      state.heartbeatTimer = null;
    }

    // Close WebSocket
    if (state.ws) {
      state.ws.close();
      state.ws = null;
    }

    const targetInfo = state.targetInfo;

    // Remove from map
    this.targets.delete(wsUrl);

    // Emit events
    this.targetRemovedEmitter.fire({
      targetInfo,
      webSocketUrl: wsUrl
    });

    this.targetStateChangedEmitter.fire({
      webSocketUrl: wsUrl,
      alive: false
    });
  }

  /**
   * Start heartbeat for a specific target
   */
  private startTargetHeartbeat(wsUrl: string, state: TargetState): void {
    if (state.heartbeatTimer) {
      clearInterval(state.heartbeatTimer);
    }

    state.heartbeatTimer = setInterval(async () => {
      try {
        await this.sendCommand(wsUrl, 'Runtime.evaluate', {
          expression: '1 + 1',
          returnByValue: true
        });

        // If we get here, the target is still alive
        if (!state.alive) {
          state.alive = true;
          this.targetStateChangedEmitter.fire({
            webSocketUrl: wsUrl,
            alive: true
          });
        }
      } catch (error) {
        // Target is dead
        if (state.alive) {
          state.alive = false;
          this.targetStateChangedEmitter.fire({
            webSocketUrl: wsUrl,
            alive: false
          });
        }
      }
    }, this.heartbeatInterval);
  }

  /**
   * Send a CDP command to a specific target
   */
  public async sendCommand(wsUrl: string, method: string, params?: Record<string, unknown>): Promise<unknown> {
    const state = this.targets.get(wsUrl);
    if (!state || !state.ws || !state.alive) {
      throw new Error(`Target not available: ${wsUrl}`);
    }

    const id = ++this.messageId;
    const message: CdpMessage = { id, method, params };

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });

      state.ws!.send(JSON.stringify(message));

      // Timeout for command response
      setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error(`CDP command timeout: ${method}`));
        }
      }, 30000);
    });
  }

  /**
   * Get all targets
   */
  public getTargets(): Map<string, TargetState> {
    return new Map(this.targets);
  }

  /**
   * Get target count
   */
  public getTargetCount(): number {
    return this.targets.size;
  }

  /**
   * Check if all targets are alive
   */
  public isAllTargetsAlive(): boolean {
    if (this.targets.size === 0) {
      return false;
    }

    for (const [, state] of this.targets) {
      if (!state.alive) {
        return false;
      }
    }

    return true;
  }

  /**
   * Get target state by WebSocket URL
   */
  public getTarget(wsUrl: string): TargetState | undefined {
    return this.targets.get(wsUrl);
  }

  /**
   * Update last inject time for a target
   */
  public updateLastInjectTime(wsUrl: string): void {
    const state = this.targets.get(wsUrl);
    if (state) {
      state.lastInjectTime = Date.now();
    }
  }

  /**
   * Increment click count for a target
   */
  public incrementClickCount(wsUrl: string): void {
    const state = this.targets.get(wsUrl);
    if (state) {
      state.clickCount++;
    }
  }

  /**
   * Get click count for a target
   */
  public getClickCount(wsUrl: string): number {
    const state = this.targets.get(wsUrl);
    return state?.clickCount ?? 0;
  }

  /**
   * Get all alive target WebSocket URLs
   */
  public getAliveTargets(): string[] {
    const aliveTargets: string[] = [];
    for (const [wsUrl, state] of this.targets) {
      if (state.alive) {
        aliveTargets.push(wsUrl);
      }
    }
    return aliveTargets;
  }

  /**
   * Dispose of all resources
   */
  public dispose(): void {
    // Stop discovery
    this.stopDiscovery();

    // Close all WebSocket connections
    for (const [wsUrl, state] of this.targets) {
      if (state.heartbeatTimer) {
        clearInterval(state.heartbeatTimer);
      }
      if (state.ws) {
        state.ws.close();
      }
      this.targets.delete(wsUrl);
    }

    // Dispose event emitters
    this.targetAddedEmitter.dispose();
    this.targetRemovedEmitter.dispose();
    this.targetStateChangedEmitter.dispose();
    this.eventEmitter.dispose();

    // Clear pending requests
    this.pendingRequests.clear();

    logger.info('TargetManager disposed');
  }
}
