import { Disposable } from 'vscode';
import { logger } from '../utils/logger';
import { DEFAULT_CDP_PORT, CDP_PORT_FALLBACKS } from '../utils/constants';
import { settings } from '../config/settings';
import { isWindows } from '../utils/platform';
import * as http from 'http';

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
 * CdpEngine - Chrome DevTools Protocol port discovery manager
 */
export class CdpEngine implements Disposable {
  /**
   * Discover the CDP port using multiple strategies
   * Cascade: config port → 9333 → 9000 → 9001 → 9002 → 9003 → 9004 → 9005 → 9222
   */
  public async discoverPort(): Promise<number> {
    const config = settings.getAll();
    const portsToTry = [config.cdpPort, ...CDP_PORT_FALLBACKS];
    if (!portsToTry.includes(DEFAULT_CDP_PORT)) {
      portsToTry.splice(1, 0, DEFAULT_CDP_PORT);
    }

    // Remove duplicates
    const uniquePorts = [...new Set(portsToTry)];

    logger.info(`Starting CDP port discovery with ports: ${uniquePorts.join(', ')}`);

    // First, try process sniffing
    const sniffedPort = await this.sniffProcessPort();
    if (sniffedPort > 0) {
      const isAvailable = await this.checkPortAvailability(sniffedPort);
      if (isAvailable) {
        logger.info(`CDP port discovered via process sniffing: ${sniffedPort}`);
        return sniffedPort;
      }
    }

    // Then try HTTP discovery for each port
    for (const port of uniquePorts) {
      const isAvailable = await this.checkPortAvailability(port);
      if (isAvailable) {
        logger.info(`CDP port discovered via HTTP discovery: ${port}`);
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
   */
  private async sniffProcessPort(): Promise<number> {
    try {
      const fs = await import('fs/promises');
      const path = await import('path');
      const os = await import('os');

      const pathsToTry: string[] = [];
      const appData = process.env.APPDATA;
      const home = os.homedir();

      if (isWindows() && appData) {
        pathsToTry.push(path.join(appData, 'Antigravity', 'DevToolsActivePort'));
        pathsToTry.push(path.join(appData, 'antigravity', 'DevToolsActivePort'));
        pathsToTry.push(path.join(appData, 'Code', 'DevToolsActivePort'));
      } else {
        if (process.platform === 'darwin') {
          pathsToTry.push(path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'));
          pathsToTry.push(path.join(home, 'Library', 'Application Support', 'Code', 'DevToolsActivePort'));
        } else {
          pathsToTry.push(path.join(home, '.config', 'Antigravity', 'DevToolsActivePort'));
          pathsToTry.push(path.join(home, '.config', 'Code', 'DevToolsActivePort'));
        }
      }

      for (const p of pathsToTry) {
        try {
          const content = (await fs.readFile(p, 'utf8')).trim();
          const lines = content.split(/\r?\n/);
          if (lines.length > 0) {
            const port = parseInt(lines[0], 10);
            if (!isNaN(port) && port > 0 && port < 65536) {
              logger.info(`Found DevToolsActivePort at ${p}: ${port}`);
              return port;
            }
          }
        } catch (e) {
          // File not found or unreadable, try next
        }
      }
    } catch (error) {
      logger.debug(`DevToolsActivePort reading failed: ${error}`);
    }
    return 0;
  }

  public dispose(): void {
    // No longer holding any resources
  }
}
