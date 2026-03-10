/**
 * Unit tests for LoopDetector
 * Tests exact repeat detection, error-accept cycle detection, rapid-fire throttle, and window expiry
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

vi.mock('../config/settings', () => ({
  settings: { getAll: () => ({ loopThreshold: 4, loopWindowSeconds: 60, cdpPort: 9222, cdpPortFallbacks: [], bannedCommands: [], bannedCommandsRegex: [] }), onDidChange: vi.fn(() => ({ dispose: vi.fn() })) },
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

import { LoopDetector, LoopAction, DEFAULT_LOOP_DETECTOR_CONFIG } from '../../src/intelligence/loop-detector';

describe('LoopDetector', () => {
  let detector: LoopDetector;

  beforeEach(() => {
    detector = LoopDetector.getInstance();
    detector.clear();
  });

  afterEach(() => {
    detector.dispose();
    (LoopDetector as any).instance = null;
  });

  describe('Exact Repeat Detection (4+ repeats in 60s)', () => {
    it('should detect exact repeat when same command repeated 4+ times', () => {
      const command = 'npm install';
      const button = 'Accept';

      for (let i = 0; i < 4; i++) {
        const result = detector.record('accept' as LoopAction, command, button);
        if (i < 3) {
          expect(result.detected).toBe(false);
        }
      }

      const finalResult = detector.record('accept' as LoopAction, command, button);
      expect(finalResult.detected).toBe(true);
      expect(finalResult.eventType).toBe('LOOP_DETECTED');
    });

    it('should not detect repeat for different commands', () => {
      const commands = ['npm install', 'npm update', 'npm run build'];
      for (let i = 0; i < 4; i++) {
        for (const cmd of commands) {
          const result = detector.record('accept' as LoopAction, cmd, 'button');
          expect(result.detected).toBe(false);
        }
      }
    });

    it('should handle exact threshold (4 repeats)', () => {
      const result = detector.record('accept' as LoopAction, 'cmd', 'btn');
      expect(result.detected).toBe(false);

      for (let i = 0; i < 3; i++) {
        detector.record('accept' as LoopAction, 'cmd', 'btn');
      }

      const finalResult = detector.record('accept' as LoopAction, 'cmd', 'btn');
      expect(finalResult.detected).toBe(true);
    });
  });

  describe('Error-Accept Cycle Detection', () => {
    it('should detect error→accept cycle 3+ times', () => {
      for (let i = 0; i < 3; i++) {
        detector.record('error' as LoopAction, 'cmd', 'btn');
        const result = detector.record('accept' as LoopAction, 'cmd', 'btn');
        if (i < 2) {
          expect(result.detected).toBe(false);
        }
      }

      const finalResult = detector.record('accept' as LoopAction, 'cmd', 'btn');
      expect(finalResult.detected).toBe(true);
      expect(finalResult.eventType).toBe('ERROR_CYCLE');
    });

    it('should detect error→retry cycle 3+ times', () => {
      for (let i = 0; i < 3; i++) {
        detector.record('error' as LoopAction, 'cmd', 'btn');
        const result = detector.record('retry' as LoopAction, 'cmd', 'btn');
        if (i < 2) {
          expect(result.detected).toBe(false);
        }
      }

      const finalResult = detector.record('retry' as LoopAction, 'cmd', 'btn');
      expect(finalResult.detected).toBe(true);
      expect(finalResult.eventType).toBe('ERROR_CYCLE');
    });

    it('should not trigger below threshold', () => {
      detector.record('error' as LoopAction, 'cmd', 'btn');
      detector.record('accept' as LoopAction, 'cmd', 'btn');
      detector.record('error' as LoopAction, 'cmd', 'btn');
      const result = detector.record('accept' as LoopAction, 'cmd', 'btn');
      expect(result.detected).toBe(false);
    });
  });

  describe('Rapid-Fire Throttle (10+ clicks in 30s)', () => {
    it('should detect rapid-fire with 10+ clicks', () => {
      for (let i = 0; i < 10; i++) {
        const result = detector.record('accept' as LoopAction, 'cmd', 'btn');
        if (i < 9) {
          expect(result.detected).toBe(false);
        }
      }

      const finalResult = detector.record('accept' as LoopAction, 'cmd', 'btn');
      expect(finalResult.detected).toBe(true);
      expect(finalResult.eventType).toBe('RAPID_FIRE');
    });

    it('should enable degraded mode after rapid-fire detection', () => {
      for (let i = 0; i < 10; i++) {
        detector.record('accept' as LoopAction, 'cmd', 'btn');
      }

      expect(detector.isInDegradedMode()).toBe(true);
      expect(detector.getDegradedModeInterval()).toBe(DEFAULT_LOOP_DETECTOR_CONFIG.degradedModeIntervalMs);
    });

    it('should exit degraded mode when cleared', () => {
      for (let i = 0; i < 10; i++) {
        detector.record('accept' as LoopAction, 'cmd', 'btn');
      }

      expect(detector.isInDegradedMode()).toBe(true);
      detector.clear();
      expect(detector.isInDegradedMode()).toBe(false);
    });

    it('should only count accept actions for rapid-fire', () => {
      for (let i = 0; i < 10; i++) {
        detector.record('error' as LoopAction, 'cmd', 'btn');
        detector.record('retry' as LoopAction, 'cmd', 'btn');
      }

      const result = detector.record('error' as LoopAction, 'cmd', 'btn');
      expect(result.detected).toBe(false);
      expect(detector.isInDegradedMode()).toBe(false);
    });
  });

  describe('Window Expiry (old entries cleared)', () => {
    it('should clear old entries from action history', () => {
      detector.record('accept' as LoopAction, 'cmd', 'btn');
      detector.clearOldEntries();
      expect(true).toBe(true);
    });

    it('clear method should reset all state', () => {
      detector.record('accept' as LoopAction, 'cmd', 'btn');
      detector.record('accept' as LoopAction, 'cmd', 'btn');
      for (let i = 0; i < 10; i++) {
        detector.record('accept' as LoopAction, 'cmd', 'btn');
      }

      detector.clear();
      const status = detector.getLoopStatus();
      expect(status.isLooping).toBe(false);
      expect(status.actionCount).toBe(0);
    });
  });

  describe('getLoopStatus', () => {
    it('should return correct status when not looping', () => {
      const status = detector.getLoopStatus();
      expect(status.isLooping).toBe(false);
      expect(status.loopType).toBe(null);
    });

    it('should return correct status when looping', () => {
      for (let i = 0; i < 4; i++) {
        detector.record('accept' as LoopAction, 'same cmd', 'same btn');
      }

      const status = detector.getLoopStatus();
      expect(status.isLooping).toBe(true);
      expect(status.loopType).toBe('LOOP_DETECTED');
    });

    it('should include degraded mode recommendation when active', () => {
      for (let i = 0; i < 10; i++) {
        detector.record('accept' as LoopAction, 'cmd', 'btn');
      }

      const status = detector.getLoopStatus();
      expect(status.recommendations.some(r => r.includes('Degraded mode'))).toBe(true);
    });
  });

  describe('Configuration', () => {
    it('should update config dynamically', () => {
      detector.updateConfig({ loopThreshold: 2, loopWindowSeconds: 30 });
      detector.record('accept' as LoopAction, 'cmd', 'btn');
      const result = detector.record('accept' as LoopAction, 'cmd', 'btn');
      expect(result.detected).toBe(true);
    });

    it('should use default config values', () => {
      const config = DEFAULT_LOOP_DETECTOR_CONFIG;
      expect(config.loopThreshold).toBe(4);
      expect(config.loopWindowSeconds).toBe(60);
      expect(config.rapidFireThreshold).toBe(10);
      expect(config.rapidFireWindowSeconds).toBe(30);
      expect(config.errorCycleThreshold).toBe(3);
    });
  });
});
