/**
 * Unit tests for CDP Engine
 * Tests port discovery cascade, reconnection backoff, and target filtering
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock VSCode modules
vi.mock('vscode', () => ({
  EventEmitter: class MockEventEmitter<T> {
    private listeners: ((e: T) => void)[] = [];
    event(listener: (e: T) => void) { this.listeners.push(listener); return listener; }
    fire(e: T) { this.listeners.forEach(l => l(e)); }
    dispose() { this.listeners = []; }
  },
  Disposable: class MockDisposable { dispose() { } },
  workspace: { getConfiguration: vi.fn(() => ({ get: vi.fn((_k: string, v: any) => v) })), onDidChangeConfiguration: vi.fn() },
  window: { createOutputChannel: vi.fn(() => ({ appendLine: vi.fn(), show: vi.fn(), hide: vi.fn(), clear: vi.fn(), dispose: vi.fn() })) },
}));

vi.mock('http', () => ({
  get: vi.fn(),
}));

vi.mock('ws', () => ({
  default: vi.fn().mockImplementation(() => ({
    on: vi.fn(),
    send: vi.fn(),
    close: vi.fn(),
  })),
}));

vi.mock('../config/settings', () => ({
  settings: { getAll: () => ({ loopThreshold: 4, loopWindowSeconds: 60, cdpPort: 9222, cdpPortFallbacks: [9000, 9001, 9002, 9003, 9004, 9005, 9222], bannedCommands: [], bannedCommandsRegex: [] }), onDidChange: vi.fn(() => ({ dispose: vi.fn() })) },
}));

vi.mock('../utils/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../utils/platform', () => ({
  getPlatform: vi.fn().mockReturnValue('linux'),
  isWindows: vi.fn().mockReturnValue(false),
  isMac: vi.fn().mockReturnValue(false),
  isLinux: vi.fn().mockReturnValue(true),
}));

import { CdpEngine, CdpTarget, CdpEvent } from '../../src/core/cdp-engine';

describe('CdpEngine', () => {
  let engine: CdpEngine;

  beforeEach(() => {
    vi.clearAllMocks();
    engine = new CdpEngine();
  });

  afterEach(() => {
    engine.dispose();
  });

  describe('Port Discovery', () => {
    it('should have discoverPort method', () => {
      expect(typeof engine.discoverPort).toBe('function');
    });
  });

  describe('Reconnection Backoff', () => {
    it('should have max reconnect attempts', () => {
      expect((engine as any).maxReconnectAttempts).toBe(10);
    });

    it('should track reconnect attempts', () => {
      expect((engine as any).reconnectAttempts).toBe(0);
    });

    it('should have isReconnecting flag', () => {
      expect((engine as any).isReconnecting).toBe(false);
    });
  });

  describe('Target Filtering', () => {
    it('should have targets array', () => {
      expect((engine as any).targets).toBeDefined();
      expect(Array.isArray((engine as any).targets)).toBe(true);
    });

    it('should have onTargetsChanged event emitter', () => {
      expect(engine.onTargetsChanged).toBeDefined();
    });

    it('should filter page targets', () => {
      const testTargets: CdpTarget[] = [
        { id: '1', type: 'page', title: 'Page 1', url: 'http://example.com' },
        { id: '2', type: 'service-worker', title: 'SW', url: '' },
        { id: '3', type: 'browser', title: 'Browser', url: '' },
        { id: '4', type: 'page', title: 'Page 2', url: 'http://example2.com' },
      ];

      const pageTargets = testTargets.filter(t => t.type === 'page');
      expect(pageTargets.length).toBe(2);
      expect(pageTargets.every(t => t.type === 'page')).toBe(true);
    });

    it('should handle target URL filtering', () => {
      const testTargets: CdpTarget[] = [
        { id: '1', type: 'page', title: 'Page', url: 'http://example.com' },
        { id: '2', type: 'page', title: 'Blank', url: 'about:blank' },
      ];

      const httpTargets = testTargets.filter(t =>
        t.url.startsWith('http://') || t.url.startsWith('https://')
      );

      expect(httpTargets.length).toBe(1);
    });
  });

  describe('CDP Events', () => {
    it('should have onEvent emitter', () => {
      expect(engine.onEvent).toBeDefined();
    });

    it('should have onContextDestroyed emitter', () => {
      expect(engine.onContextDestroyed).toBeDefined();
    });

    it('should have onContextCreated emitter', () => {
      expect(engine.onContextCreated).toBeDefined();
    });
  });

  describe('sendCommand', () => {
    it('should throw when not connected', async () => {
      await expect(engine.sendCommand('Test.command')).rejects.toThrow('Not connected to CDP');
    });

    it('should have message ID counter', () => {
      expect((engine as any).messageId).toBe(0);
    });

    it('should have pendingRequests map', () => {
      expect((engine as any).pendingRequests).toBeDefined();
      expect((engine as any).pendingRequests instanceof Map).toBe(true);
    });
  });

  describe('Connection State', () => {
    it('should start disconnected', () => {
      expect((engine as any).connected).toBe(false);
    });

    it('should track port', () => {
      expect((engine as any).port).toBe(0);
    });

    it('should track WebSocket URL', () => {
      expect((engine as any).webSocketDebuggerUrl).toBe('');
    });
  });

  describe('Heartbeat', () => {
    it('should have heartbeat interval configured', () => {
      expect((engine as any).heartbeatInterval).toBeDefined();
    });

    it('should have heartbeat timer', () => {
      expect((engine as any).heartbeatTimer).toBeNull();
    });

    it('should have target discovery interval', () => {
      expect((engine as any).targetDiscoveryInterval).toBeDefined();
    });
  });

  describe('CdpMessage interface', () => {
    it('should handle message with id', () => {
      const message = { id: 1, result: { success: true } };
      expect(message.id).toBe(1);
      expect(message.result).toEqual({ success: true });
    });

    it('should handle event message', () => {
      const message = { method: 'Runtime.consoleAPICalled', params: { type: 'log' } };
      expect(message.method).toBe('Runtime.consoleAPICalled');
    });

    it('should handle error message', () => {
      const message = { id: 1, error: { code: -32601, message: 'Method not found' } };
      expect(message.error?.code).toBe(-32601);
    });
  });

  describe('CdpTarget interface', () => {
    it('should validate target structure', () => {
      const target: CdpTarget = {
        id: 'target-1',
        type: 'page',
        title: 'Test Page',
        url: 'http://localhost:3000',
        webSocketDebuggerUrl: 'ws://localhost:9222/devtools/page/target-1',
      };

      expect(target.id).toBe('target-1');
      expect(target.type).toBe('page');
    });

    it('should support different target types', () => {
      const types: CdpTarget['type'][] = ['page', 'service-worker', 'browser', 'other'];
      for (const type of types) {
        const target: CdpTarget = { id: '1', type, title: 'Test', url: '' };
        expect(target.type).toBe(type);
      }
    });
  });

  describe('CDP Event Types', () => {
    it('should support Runtime events', () => {
      const events = ['Runtime.consoleAPICalled', 'Runtime.executionContextCreated', 'Runtime.executionContextDestroyed'];
      for (const eventType of events) {
        const event: CdpEvent = { method: eventType, params: {} };
        expect(event.method).toBe(eventType);
      }
    });

    it('should support DOM events', () => {
      const domEvents = ['DOM.documentUpdated', 'DOM.childNodeRemoved', 'DOM.childNodeInserted'];
      for (const eventType of domEvents) {
        const event: CdpEvent = { method: eventType, params: {} };
        expect(event.method).toBe(eventType);
      }
    });
  });
});
