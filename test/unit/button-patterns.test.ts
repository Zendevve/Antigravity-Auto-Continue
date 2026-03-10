/**
 * Unit tests for Button Patterns
 * Tests accept pattern matching, reject exclusion, and word boundary regex
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock vscode modules for tests that need it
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

// Import the functions to test - these don't require VSCode mocks
import {
  matchesWithWordBoundary,
  matchesAcceptPattern,
  matchesRejectPattern,
  ACCEPT_PATTERNS,
  REJECT_PATTERNS,
  AcceptPattern
} from '../../src/inject/button-patterns';

describe('Button Patterns', () => {
  describe('matchesWithWordBoundary', () => {
    it('should match exact word', () => {
      expect(matchesWithWordBoundary('accept', 'accept')).toBe(true);
      expect(matchesWithWordBoundary('Accept', 'accept')).toBe(true);
      expect(matchesWithWordBoundary('ACCEPT', 'accept')).toBe(true);
    });

    it('should match word at start of text', () => {
      expect(matchesWithWordBoundary('accept all', 'accept')).toBe(true);
      expect(matchesWithWordBoundary('accepting', 'accept')).toBe(false);
    });

    it('should match word at end of text', () => {
      expect(matchesWithWordBoundary('click accept', 'accept')).toBe(true);
      expect(matchesWithWordBoundary('preaccept', 'accept')).toBe(false);
    });

    it('should match word in middle of text', () => {
      expect(matchesWithWordBoundary('please accept the terms', 'accept')).toBe(true);
    });

    it('should not match partial words', () => {
      expect(matchesWithWordBoundary('accepted', 'accept')).toBe(false);
      expect(matchesWithWordBoundary('acceptance', 'accept')).toBe(false);
      expect(matchesWithWordBoundary('acceptor', 'accept')).toBe(false);
    });

    it('should handle special characters in pattern', () => {
      expect(matchesWithWordBoundary('test (pattern)', 'pattern')).toBe(true);
    });

    it('should handle empty inputs', () => {
      expect(matchesWithWordBoundary('', 'accept')).toBe(false);
      expect(matchesWithWordBoundary('accept', '')).toBe(false);
      expect(matchesWithWordBoundary('', '')).toBe(false);
    });

    it('should be case insensitive', () => {
      expect(matchesWithWordBoundary('ACCEPT', 'accept')).toBe(true);
      expect(matchesWithWordBoundary('Accept', 'ACCEPT')).toBe(true);
    });
  });

  describe('Accept Pattern Matching', () => {
    it('should match exact patterns', () => {
      expect(matchesAcceptPattern('yes', { text: 'yes', matchType: 'exact', priority: 1 })).toBe(true);
      expect(matchesAcceptPattern('no', { text: 'yes', matchType: 'exact', priority: 1 })).toBe(false);
      expect(matchesAcceptPattern('YES', { text: 'yes', matchType: 'exact', priority: 1 })).toBe(true);
    });

    it('should match startsWith patterns', () => {
      expect(matchesAcceptPattern('accept', { text: 'accept', matchType: 'startsWith', priority: 1 })).toBe(true);
      expect(matchesAcceptPattern('accept all', { text: 'accept', matchType: 'startsWith', priority: 1 })).toBe(true);
      expect(matchesAcceptPattern('accepted', { text: 'accept', matchType: 'startsWith', priority: 1 })).toBe(true);
      expect(matchesAcceptPattern('preaccept', { text: 'accept', matchType: 'startsWith', priority: 1 })).toBe(false);
    });

    it('should match contains patterns', () => {
      expect(matchesAcceptPattern('accept all cookies', { text: 'accept all', matchType: 'contains', priority: 1 })).toBe(true);
      expect(matchesAcceptPattern('I accept the terms', { text: 'accept all', matchType: 'contains', priority: 1 })).toBe(true);
      expect(matchesAcceptPattern('accept', { text: 'accept all', matchType: 'contains', priority: 1 })).toBe(false);
    });

    it('should handle case insensitivity', () => {
      const pattern: AcceptPattern = { text: 'accept', matchType: 'startsWith', priority: 1 };
      expect(matchesAcceptPattern('ACCEPT', pattern)).toBe(true);
      expect(matchesAcceptPattern('Accept', pattern)).toBe(true);
      expect(matchesAcceptPattern('aCcEpT', pattern)).toBe(true);
    });

    it('should have valid ACCEPT_PATTERNS defined', () => {
      expect(ACCEPT_PATTERNS.length).toBeGreaterThan(0);
      const acceptAllPattern = ACCEPT_PATTERNS.find(p => p.text === 'accept all');
      expect(acceptAllPattern).toBeDefined();
      expect(acceptAllPattern?.matchType).toBe('contains');
      expect(acceptAllPattern?.priority).toBe(10);
    });

    it('should prioritize patterns by priority', () => {
      for (let i = 1; i < ACCEPT_PATTERNS.length; i++) {
        expect(ACCEPT_PATTERNS[i - 1].priority).toBeGreaterThanOrEqual(ACCEPT_PATTERNS[i].priority);
      }
    });
  });

  describe('Reject Exclusion', () => {
    it('should have REJECT_PATTERNS defined', () => {
      expect(REJECT_PATTERNS).toBeDefined();
      expect(REJECT_PATTERNS.length).toBeGreaterThan(0);
    });

    it('should match reject patterns', () => {
      expect(matchesRejectPattern('reject')).toBe(true);
      expect(matchesRejectPattern('REJECT')).toBe(true);
      expect(matchesRejectPattern('deny')).toBe(true);
      expect(matchesRejectPattern('Deny')).toBe(true);
      expect(matchesRejectPattern('cancel')).toBe(true);
      expect(matchesRejectPattern('stop')).toBe(true);
      expect(matchesRejectPattern('abort')).toBe(true);
      expect(matchesRejectPattern('dismiss')).toBe(true);
    });

    it('should not match non-reject patterns', () => {
      expect(matchesRejectPattern('accept')).toBe(false);
      expect(matchesRejectPattern('allow')).toBe(false);
      expect(matchesRejectPattern('proceed')).toBe(false);
      expect(matchesRejectPattern('continue')).toBe(false);
    });

    it('should use word boundaries for rejection', () => {
      expect(matchesRejectPattern('rejected')).toBe(false);
      expect(matchesRejectPattern('denied')).toBe(false);
      expect(matchesRejectPattern('cancellation')).toBe(false);
    });

    it('should handle empty input', () => {
      expect(matchesRejectPattern('')).toBe(false);
    });
  });

  describe('Pattern Priority Order', () => {
    it('should have accept all at highest priority', () => {
      const acceptAll = ACCEPT_PATTERNS.find(p => p.text === 'accept all');
      expect(acceptAll?.priority).toBe(10);
    });

    it('should have yes at lowest priority', () => {
      const yes = ACCEPT_PATTERNS.find(p => p.text === 'yes');
      expect(yes?.priority).toBe(2);
    });
  });

  describe('Real-world Button Matching', () => {
    it('should match common accept button texts', () => {
      const buttonTexts = ['Accept', 'Accept All', 'Accept Cookies', 'Run', 'Run Command', 'Allow', 'Proceed', 'Continue', 'Approve', 'Yes', 'Retry'];
      for (const text of buttonTexts) {
        const matches = ACCEPT_PATTERNS.some(pattern => matchesAcceptPattern(text, pattern));
        expect(matches).toBe(true);
      }
    });

    it('should reject common reject button texts', () => {
      const buttonTexts = ['Reject', 'Reject All', 'Deny', 'Cancel', 'Stop', 'Abort', 'Dismiss'];
      for (const text of buttonTexts) {
        expect(matchesRejectPattern(text)).toBe(true);
      }
    });

    it('should correctly filter accept vs reject buttons', () => {
      expect(matchesRejectPattern('Accept All')).toBe(false);
      expect(matchesRejectPattern('Reject All')).toBe(true);
    });
  });

  describe('Pattern Definition Integrity', () => {
    it('should have valid matchType for all patterns', () => {
      const validTypes = ['exact', 'startsWith', 'contains'];
      for (const pattern of ACCEPT_PATTERNS) {
        expect(validTypes).toContain(pattern.matchType);
      }
    });

    it('should have positive priority for all patterns', () => {
      for (const pattern of ACCEPT_PATTERNS) {
        expect(pattern.priority).toBeGreaterThan(0);
      }
    });

    it('should have non-empty text for all patterns', () => {
      for (const pattern of ACCEPT_PATTERNS) {
        expect(pattern.text.length).toBeGreaterThan(0);
      }
    });

    it('should have non-empty reject patterns', () => {
      for (const pattern of REJECT_PATTERNS) {
        expect(pattern.length).toBeGreaterThan(0);
      }
    });
  });
});
