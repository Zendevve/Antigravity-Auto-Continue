import { platform } from 'os';

/**
 * Supported platform types
 */
export type PlatformType = 'windows' | 'mac' | 'linux';

/**
 * Get the current platform
 * @returns The current platform ('windows', 'mac', or 'linux')
 */
export function getPlatform(): PlatformType {
  const osPlatform = platform().toLowerCase();

  if (osPlatform === 'win32') {
    return 'windows';
  } else if (osPlatform === 'darwin') {
    return 'mac';
  } else {
    return 'linux';
  }
}

/**
 * Check if the current platform is Windows
 * @returns true if running on Windows
 */
export function isWindows(): boolean {
  return getPlatform() === 'windows';
}

/**
 * Check if the current platform is macOS
 * @returns true if running on macOS
 */
export function isMac(): boolean {
  return getPlatform() === 'mac';
}

/**
 * Check if the current platform is Linux
 * @returns true if running on Linux
 */
export function isLinux(): boolean {
  return getPlatform() === 'linux';
}
