import { Event, EventEmitter, Disposable } from 'vscode';
import { logger } from '../utils/logger';
import { DEFAULT_CDP_PORT, CDP_PORT_FALLBACKS, DEFAULT_HEARTBEAT_INTERVAL_MS, DEFAULT_TARGET_DISCOVERY_INTERVAL_MS } from '../utils/constants';
import { settings } from '../config/settings';
import { isWindows } from '../utils/platform';
import * as http from 'http';
import WebSocket from 'ws';

/**
 * CDP Target information
 */
export interface CdpTarget {
  id: string;
  type: 'page' | 'service-worker' | 'browser' | 'other';
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

/**
 * CDP Message types
 */
export interface CdpMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string };
}

/**
 * CDP Event types
 */
export type CdpEventType =
  | 'Runtime.consoleAPICalled'
  | 'Runtime.executionContextCreated'
  | 'Runtime.executionContextDestroyed'
  | 'DOM.documentUpdated'
  | 'DOM.childNodeRemoved'
  | 'DOM.childNodeInserted';

/**
 * CDP Event data
 */
export interface CdpEvent {
  method: string;
  params: Record<string, unknown>;
}

/**
 * CdpEngine - Chrome DevTools Protocol connection manager for Antigravity
 */
export class CdpEngine implements Disposable {
  private ws: WebSocket | null = null;
  private connected: boolean = false;
  private port: number = 0;
  private webSocketDebuggerUrl: string = '';
  private messageId: number = 0;
  private pendingRequests: Map<number, { resolve: (value: unknown) => void; reject: (reason: unknown) => void }> = new Map();
  private eventEmitter: EventEmitter<CdpEvent> = new EventEmitter<CdpEvent>();
  private targets: CdpTarget[] = [];
  private targetsEmitter: EventEmitter<CdpTarget[]> = new EventEmitter<CdpTarget[]>();

  // Reconnection
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 10;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isReconnecting: boolean = false;

  // Heartbeat
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private heartbeatInterval: number = DEFAULT_HEARTBEAT_INTERVAL_MS;

  // Target discovery
  private targetDiscoveryTimer: NodeJS.Timeout | null = null;
  private targetDiscoveryInterval: number = DEFAULT_TARGET_DISCOVERY_INTERVAL_MS;

  // Context recovery
  private contextDestroyedEmitter: EventEmitter<number> = new EventEmitter<number>();
  private contextCreatedEmitter: EventEmitter<Record<string, unknown>> = new EventEmitter<Record<string, unknown>>();
  private isInjecting: boolean = false;

  // Disposable
  private disposables: Disposable[] = [];

  /**
   * Get the event emitter for CDP events
   */
  public get onEvent(): Event<CdpEvent> {
    return this.eventEmitter.event;
  }

  /**
   * Get the event emitter for target changes
   */
  public get onTargetsChanged(): Event<CdpTarget[]> {
    return this.targetsEmitter.event;
  }

  /**
   * Get the event emitter for context destruction
   */
  public get onContextDestroyed(): Event<number> {
    return this.contextDestroyedEmitter.event;
  }

  /**
   * Get the event emitter for context creation
   */
  public get onContextCreated(): Event<Record<string, unknown>> {
    return this.contextCreatedEmitter.event;
  }

  /**
   * Discover the CDP port using multiple strategies
   * Cascade: config port → 9333 → 9000 → 9001 → 9002 → 9003 → 9004 → 9005 → 9222
   */
  public async discoverPort(): Promise<number> {
    const config = settings.getAll();
    const portsToTry = [config.cdpPort, DEFAULT_CDP_PORT, ...CDP_PORT_FALLBACKS];

    // Remove duplicates
    const uniquePorts = [...new Set(portsToTry)];

    logger.info(`Starting CDP port discovery with ports: ${uniquePorts.join(', ')}`);

    // First, try process sniffing
    const sniffedPort = await this.sniffProcessPort();
    if (sniffedPort > 0) {
      const isAvailable = await this.checkPortAvailability(sniffedPort);
      if (isAvailable) {
        logger.info(`CDP port discovered via process sniffing: ${sniffedPort}`);
        this.port = sniffedPort;
        return sniffedPort;
      }
    }

    // Then try HTTP discovery for each port
    for (const port of uniquePorts) {
      const isAvailable = await this.checkPortAvailability(port);
      if (isAvailable) {
        logger.info(`CDP port discovered via HTTP discovery: ${port}`);
        this.port = port;
        return port;
      }
    }

    logger.warn('No CDP port could be discovered');
    return 0;
  }

  /**
   * Check if a port has CDP available via HTTP
   */
  private async checkPortAvailability(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const url = `http://127.0.0.1:${port}/json/version`;

      const req = http.get(url, (res: http.IncomingMessage) => {
        if (res.statusCode === 200) {
          let data = '';
          res.on('data', (chunk: string) => { data += chunk; });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              if (parsed.webSocketDebuggerUrl) {
                this.webSocketDebuggerUrl = parsed.webSocketDebuggerUrl;
                resolve(true);
                return;
              }
            } catch (e) {
              // Ignore parse errors
            }
            resolve(false);
          });
        } else {
          resolve(false);
        }
      });

      req.on('error', () => {
        resolve(false);
      });

      req.setTimeout(1000, () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  /**
   * Sniff the CDP port from running processes
   * Uses ps aux on Unix, wmic on Windows
   */
  private async sniffProcessPort(): Promise<number> {
    try {
      if (isWindows()) {
        return await this.sniffProcessPortWindows();
      } else {
        return await this.sniffProcessPortUnix();
      }
    } catch (error) {
      logger.debug(`Process sniffing failed: ${error}`);
      return 0;
    }
  }

  /**
   * Sniff CDP port on Windows using wmic
   */
  private async sniffProcessPortWindows(): Promise<number> {
    const { exec } = await import('child_process');

    return new Promise((resolve) => {
      exec('wmic process get processid,commandline', { timeout: 5000 }, (error: Error | null, stdout: string) => {
        if (error) {
          resolve(0);
          return;
        }

        const lines = stdout.split('\n');
        for (const line of lines) {
          if (line.toLowerCase().includes('antigravity') || line.includes('--remote-debugging-port')) {
            const portMatch = line.match(/--remote-debugging-port[=\s](\d+)/);
            if (portMatch) {
              const port = parseInt(portMatch[1], 10);
              if (port > 0 && port < 65536) {
                resolve(port);
                return;
              }
            }
          }
        }

        resolve(0);
      });
    });
  }

  /**
   * Sniff CDP port on Unix/macOS using ps
   */
  private async sniffProcessPortUnix(): Promise<number> {
    const { exec } = await import('child_process');

    return new Promise((resolve) => {
      exec('ps aux', { timeout: 5000 }, (error: Error | null, stdout: string) => {
        if (error) {
          resolve(0);
          return;
        }

        const lines = stdout.split('\n');
        for (const line of lines) {
          if (line.toLowerCase().includes('antigravity') && line.includes('--remote-debugging-port')) {
            const portMatch = line.match(/--remote-debugging-port[=\s](\d+)/);
            if (portMatch) {
              const port = parseInt(portMatch[1], 10);
              if (port > 0 && port < 65536) {
                resolve(port);
                return;
              }
            }
          }
        }

        resolve(0);
      });
    });
  }

  /**
   * Connect to CDP using WebSocket
   */
  public async connect(): Promise<boolean> {
    // First discover the port if not already set
    if (this.port === 0) {
      const discoveredPort = await this.discoverPort();
      if (discoveredPort === 0) {
        logger.error('Cannot connect: no CDP port available');
        return false;
      }
    }

    // Get the WebSocket debugger URL if not already set
    if (!this.webSocketDebuggerUrl) {
      const targetInfo = await this.getTargetInfo();
      if (!targetInfo || !targetInfo.webSocketDebuggerUrl) {
        logger.error('Cannot connect: no WebSocket debugger URL available');
        return false;
      }
      this.webSocketDebuggerUrl = targetInfo.webSocketDebuggerUrl;
    }

    return this.establishConnection();
  }

  /**
   * Get target information from CDP
   */
  private async getTargetInfo(): Promise<CdpTarget | null> {
    return new Promise((resolve) => {
      const url = `http://127.0.0.1:${this.port}/json/version`;

      const req = http.get(url, (res: http.IncomingMessage) => {
        if (res.statusCode === 200) {
          let data = '';
          res.on('data', (chunk: string) => { data += chunk; });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              resolve({
                id: parsed.id || '',
                type: 'page',
                title: parsed.Title || 'Unknown',
                url: parsed.url || '',
                webSocketDebuggerUrl: parsed.webSocketDebuggerUrl
              });
            } catch (e) {
              resolve(null);
            }
          });
        } else {
          resolve(null);
        }
      });

      req.on('error', () => {
        resolve(null);
      });

      req.setTimeout(1000, () => {
        req.destroy();
        resolve(null);
      });
    });
  }

  /**
   * Establish WebSocket connection
   */
  private async establishConnection(): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        // Connect to the WebSocket debugger URL
        const wsUrl = this.webSocketDebuggerUrl.startsWith('ws://')
          ? this.webSocketDebuggerUrl
          : `ws://127.0.0.1:${this.port}${this.webSocketDebuggerUrl}`;

        this.ws = new WebSocket(wsUrl);

        this.ws.on('open', () => {
          this.connected = true;
          this.reconnectAttempts = 0;

          logger.info(`Connected to CDP on port ${this.port}`);

          // Start heartbeat
          this.startHeartbeat();

          // Start target discovery
          this.startTargetDiscovery();

          // Subscribe to CDP domains
          this.subscribeToDomains();

          resolve(true);
        });

        this.ws.on('message', (data: WebSocket.Data) => {
          try {
            const message = JSON.parse(data.toString()) as CdpMessage;
            this.handleResponse(message);
          } catch (e) {
            logger.debug(`Failed to parse CDP message: ${e}`);
          }
        });

        this.ws.on('close', () => {
          logger.info('CDP WebSocket closed');
          this.connected = false;
          this.stopHeartbeat();
          this.handleDisconnection();
        });

        this.ws.on('error', (error: Error) => {
          logger.error(`CDP WebSocket error: ${error.message}`);
          this.connected = false;
          resolve(false);
        });

      } catch (error) {
        logger.error(`Failed to establish CDP connection: ${error}`);
        resolve(false);
      }
    });
  }

  /**
   * Subscribe to CDP domains
   */
  private async subscribeToDomains(): Promise<void> {
    // Enable Runtime domain
    await this.sendCommand('Runtime.enable');

    // Enable DOM domain
    await this.sendCommand('DOM.enable');

    // Subscribe to console API calls
    await this.sendCommand('Runtime.enable');

    logger.debug('Subscribed to CDP domains: Runtime, DOM');
  }

  /**
   * Send a CDP command
   */
  public async sendCommand(method: string, params?: Record<string, unknown>): Promise<unknown> {
    if (!this.connected || !this.ws) {
      throw new Error('Not connected to CDP');
    }

    const id = ++this.messageId;
    const message: CdpMessage = { id, method, params };

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });

      this.ws!.send(JSON.stringify(message));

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
   * Handle CDP response
   */
  private handleResponse(message: CdpMessage): void {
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
      // This is an event
      this.handleEvent({ method: message.method, params: message.params || {} });
    }
  }

  /**
   * Handle CDP event
   */
  private handleEvent(event: CdpEvent): void {
    // Emit the event
    this.eventEmitter.fire(event);

    // Handle specific events
    switch (event.method) {
      case 'Runtime.executionContextDestroyed':
        const contextId = (event.params as { executionContextId: number }).executionContextId;
        this.contextDestroyedEmitter.fire(contextId);
        // Schedule re-injection
        this.scheduleReinject(500);
        break;

      case 'Runtime.executionContextCreated':
        this.contextCreatedEmitter.fire(event.params as Record<string, unknown>);
        break;

      case 'Runtime.consoleAPICalled':
        // Handle console events
        break;

      case 'DOM.documentUpdated':
        // Handle DOM updates
        break;
    }
  }

  /**
   * Schedule re-injection after context destruction
   */
  private scheduleReinject(delayMs: number): void {
    if (this.isInjecting) {
      return;
    }

    this.isInjecting = true;
    setTimeout(() => {
      this.isInjecting = false;
      // Re-inject would be called here via an event
      logger.info('Context destroyed, re-injection triggered');
    }, delayMs);
  }

  /**
   * Start heartbeat to check if Antigravity is alive
   */
  private startHeartbeat(): void {
    this.stopHeartbeat();

    const config = settings.getAll();
    this.heartbeatInterval = config.heartbeatIntervalMs || DEFAULT_HEARTBEAT_INTERVAL_MS;

    this.heartbeatTimer = setInterval(async () => {
      if (!this.connected) {
        return;
      }

      try {
        const result = await this.sendCommand('Runtime.evaluate', {
          expression: 'window.__NOVA_ALIVE',
          returnByValue: true
        });

        const response = result as { result?: { value?: unknown } };
        if (!response.result || response.result.value === undefined) {
          logger.warn('Heartbeat check failed: __NOVA_ALIVE not found');
          // Re-inject
          this.scheduleReinject(100);
        }
      } catch (error) {
        logger.debug(`Heartbeat error: ${error}`);
      }
    }, this.heartbeatInterval);

    logger.debug(`Heartbeat started with interval ${this.heartbeatInterval}ms`);
  }

  /**
   * Stop heartbeat
   */
  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  /**
   * Start target discovery
   */
  private async startTargetDiscovery(): Promise<void> {
    await this.discoverTargets();

    const config = settings.getAll();
    this.targetDiscoveryInterval = config.targetDiscoveryIntervalMs || DEFAULT_TARGET_DISCOVERY_INTERVAL_MS;

    this.targetDiscoveryTimer = setInterval(async () => {
      if (this.connected) {
        await this.discoverTargets();
      }
    }, this.targetDiscoveryInterval);

    logger.debug(`Target discovery started with interval ${this.targetDiscoveryInterval}ms`);
  }

  /**
   * Discover CDP targets
   */
  public async getTargets(): Promise<CdpTarget[]> {
    return this.discoverTargets();
  }

  /**
   * Discover CDP targets (pages, workers, etc.)
   */
  private async discoverTargets(): Promise<CdpTarget[]> {
    return new Promise((resolve) => {
      const url = `http://127.0.0.1:${this.port}/json/list`;

      const req = http.get(url, (res: http.IncomingMessage) => {
        if (res.statusCode === 200) {
          let data = '';
          res.on('data', (chunk: string) => { data += chunk; });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data) as Array<{
                id: string;
                type: string;
                title: string;
                url: string;
                webSocketDebuggerUrl?: string;
              }>;

              this.targets = parsed.map(p => ({
                id: p.id,
                type: p.type as CdpTarget['type'],
                title: p.title,
                url: p.url,
                webSocketDebuggerUrl: p.webSocketDebuggerUrl
              }));

              this.targetsEmitter.fire(this.targets);
              resolve(this.targets);
            } catch (e) {
              resolve([]);
            }
          });
        } else {
          resolve([]);
        }
      });

      req.on('error', () => {
        resolve([]);
      });

      req.setTimeout(1000, () => {
        req.destroy();
        resolve([]);
      });
    });
  }

  /**
   * Check if connected to CDP
   */
  public isConnected(): boolean {
    return this.connected;
  }

  /**
   * Disconnect from CDP
   */
  public async disconnect(): Promise<void> {
    this.stopHeartbeat();
    this.stopTargetDiscovery();

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    this.connected = false;
    this.port = 0;
    this.webSocketDebuggerUrl = '';

    // Clear pending requests
    for (const [, pending] of this.pendingRequests) {
      pending.reject(new Error('Disconnected'));
    }
    this.pendingRequests.clear();

    logger.info('Disconnected from CDP');
  }

  /**
   * Stop target discovery
   */
  private stopTargetDiscovery(): void {
    if (this.targetDiscoveryTimer) {
      clearInterval(this.targetDiscoveryTimer);
      this.targetDiscoveryTimer = null;
    }
  }

  /**
   * Handle disconnection and attempt reconnection
   */
  private async handleDisconnection(): Promise<void> {
    if (this.isReconnecting) {
      return;
    }

    this.isReconnecting = true;
    this.connected = false;

    logger.warn(`CDP disconnected, attempting reconnection (attempt ${this.reconnectAttempts + 1})`);

    await this.disconnect();

    // Exponential backoff: 1s → 2s → 4s → ... → 30s cap
    const baseDelay = 1000;
    const maxDelay = 30000;
    const delay = Math.min(baseDelay * Math.pow(2, this.reconnectAttempts), maxDelay);

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectAttempts++;

      if (this.reconnectAttempts >= this.maxReconnectAttempts) {
        logger.error('Max reconnection attempts reached');
        this.isReconnecting = false;
        return;
      }

      // Re-discover port
      await this.discoverPort();

      // Try to connect
      const success = await this.connect();

      if (!success) {
        await this.handleDisconnection();
      } else {
        this.reconnectAttempts = 0;
        this.isReconnecting = false;
        logger.info('Reconnection successful');
      }
    }, delay);
  }

  /**
   * Dispose of the CDP engine
   */
  public dispose(): void {
    // Clear reconnection timer
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.disconnect();

    this.eventEmitter.dispose();
    this.targetsEmitter.dispose();
    this.contextDestroyedEmitter.dispose();
    this.contextCreatedEmitter.dispose();

    for (const disposable of this.disposables) {
      disposable.dispose();
    }

    logger.info('CDP Engine disposed');
  }
}

/**
 * Create a new CdpEngine instance
 */
export function createCdpEngine(): CdpEngine {
  return new CdpEngine();
}
