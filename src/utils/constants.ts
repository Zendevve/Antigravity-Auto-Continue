/**
 * Nova Extension Constants
 *
 * Shared constants used throughout the Nova extension
 */

// Extension identifiers
export const NOVA_EXTENSION_NAME = 'Nova';
export const NOVA_OUTPUT_CHANNEL = 'Nova';

// Chrome DevTools Protocol (CDP) configuration
export const DEFAULT_CDP_PORT = 9333;
export const CDP_PORT_FALLBACKS = [9000, 9001, 9002, 9003, 9004, 9005, 9222];

// Timing and interval constants (in milliseconds)
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 3000;
export const DEFAULT_TARGET_DISCOVERY_INTERVAL_MS = 8000;
export const DEFAULT_POLL_INTERVAL_MS = 1500;
export const DEFAULT_CLICK_COOLDOWN_MS = 5000;
export const DEFAULT_GLOBAL_THROTTLE_MS = 150;
export const DEFAULT_MUTATION_DELAY_MS = 80;

// Loop detection thresholds
export const DEFAULT_LOOP_THRESHOLD = 4;
export const DEFAULT_LOOP_WINDOW_SECONDS = 60;

// Event system
export const EVENT_PREFIX = '[NOVA]';
