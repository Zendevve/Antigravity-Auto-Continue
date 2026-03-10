import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { execSync } from 'child_process';
import { getPlatform, PlatformType } from '../utils/platform';
import { logger } from '../utils/logger';
import { DEFAULT_CDP_PORT } from '../utils/constants';

/**
 * Result of a patch operation
 */
export interface PatchResult {
  success: boolean;
  message: string;
  patchedPaths?: string[];
  errors?: string[];
}

/**
 * LauncherPatcher - Utility to patch launcher shortcuts to include CDP port argument
 *
 * Supports:
 * - Windows: .lnk files (Desktop, Start Menu)
 * - macOS: .command files, .zshrc alias
 * - Linux: .sh files, .desktop files
 */
export class LauncherPatcher {
  private platform: PlatformType;
  private cdpPort: number;

  constructor(cdpPort: number = DEFAULT_CDP_PORT) {
    this.platform = getPlatform();
    this.cdpPort = cdpPort;
  }

  /**
   * Main patch method - patches all detected launchers for the current platform
   * @returns PatchResult with success status and details
   */
  public async patch(): Promise<PatchResult> {
    logger.info(`Starting launcher patch for platform: ${this.platform}`);

    try {
      switch (this.platform) {
        case 'windows':
          return await this.patchWindows();
        case 'mac':
          return await this.patchMac();
        case 'linux':
          return await this.patchLinux();
        default:
          return {
            success: false,
            message: `Unsupported platform: ${this.platform}`,
          };
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error(`Launcher patch failed: ${errorMessage}`);
      return {
        success: false,
        message: `Patch failed: ${errorMessage}`,
        errors: [errorMessage],
      };
    }
  }

  /**
   * Windows: Detect and patch .lnk files on Desktop and Start Menu
   */
  private async patchWindows(): Promise<PatchResult> {
    const patchedPaths: string[] = [];
    const errors: string[] = [];

    // Get Desktop and Start Menu paths
    const desktopPath = path.join(os.homedir(), 'Desktop');
    const startMenuPath = path.join(os.homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs');

    // Search for Antigravity launcher shortcuts
    const searchPaths = [desktopPath, startMenuPath];
    const lnkFiles = this.findLnkFiles(searchPaths, ['antigravity', 'antigrav', 'ag']);

    logger.info(`Found ${lnkFiles.length} potential Antigravity shortcuts`);

    for (const lnkFile of lnkFiles) {
      try {
        const success = await this.patchWindowsShortcut(lnkFile);
        if (success) {
          patchedPaths.push(lnkFile);
          logger.info(`Successfully patched: ${lnkFile}`);
        }
      } catch (error) {
        const errorMessage = `Failed to patch ${lnkFile}: ${error instanceof Error ? error.message : String(error)}`;
        errors.push(errorMessage);
        logger.warn(errorMessage);
      }
    }

    // If no shortcuts found, suggest creating a new one
    if (lnkFiles.length === 0) {
      return {
        success: false,
        message: 'No Antigravity shortcuts found. Please create a shortcut or use manual setup.',
        errors: ['No shortcuts detected'],
      };
    }

    return {
      success: patchedPaths.length > 0,
      message: patchedPaths.length > 0
        ? `Successfully patched ${patchedPaths.length} shortcut(s)`
        : 'Failed to patch any shortcuts',
      patchedPaths,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  /**
   * Find .lnk files matching Antigravity in specified directories
   */
  private findLnkFiles(directories: string[], keywords: string[]): string[] {
    const results: string[] = [];

    for (const dir of directories) {
      if (!fs.existsSync(dir)) {
        continue;
      }

      try {
        const files = fs.readdirSync(dir);
        for (const file of files) {
          if (file.toLowerCase().endsWith('.lnk')) {
            const baseName = file.replace(/\.lnk$/i, '').toLowerCase();
            if (keywords.some(kw => baseName.includes(kw))) {
              results.push(path.join(dir, file));
            }
          }
        }
      } catch (error) {
        logger.warn(`Error reading directory ${dir}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    return results;
  }

  /**
   * Patch a Windows .lnk file using PowerShell to modify the Target field
   * Note: This uses a PowerShell script to manipulate the shortcut
   */
  private async patchWindowsShortcut(lnkPath: string): Promise<boolean> {
    // Read the current target using PowerShell
    const psScript = `
      $shell = New-Object -ComObject WScript.Shell
      $shortcut = $shell.CreateShortcut('${lnkPath.replace(/'/g, "''")}')
      Write-Output $shortcut.TargetPath
    `;

    try {
      const currentTarget = execSync(`powershell -Command "${psScript}"`, { encoding: 'utf8' }).trim();

      if (!currentTarget) {
        logger.warn(`Could not read target path for: ${lnkPath}`);
        return false;
      }

      // Check if port is already added
      if (currentTarget.includes('--remote-debugging-port')) {
        logger.info(`Shortcut already has debugging port: ${lnkPath}`);
        return true;
      }

      // Add the debugging port to the target
      const newTarget = `${currentTarget} --remote-debugging-port=${this.cdpPort}`;

      const updateScript = `
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut('${lnkPath.replace(/'/g, "''")}')
        $shortcut.TargetPath = '${newTarget.replace(/'/g, "''")}'
        $shortcut.Save()
      `;

      execSync(`powershell -Command "${updateScript}"`, { encoding: 'utf8' });
      logger.info(`Updated shortcut target: ${currentTarget} -> ${newTarget}`);
      return true;
    } catch (error) {
      logger.error(`Error patching shortcut ${lnkPath}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /**
   * macOS: Generate .command file and offer .zshrc alias
   */
  private async patchMac(): Promise<PatchResult> {
    const patchedPaths: string[] = [];
    const errors: string[] = [];

    // Get Applications folder path
    const applicationsPath = '/Applications';
    const homeApplicationsPath = path.join(os.homedir(), 'Applications');

    // Search for Antigravity app
    const appPaths = [applicationsPath, homeApplicationsPath];
    const appFiles = this.findMacApps(appPaths, ['antigravity', 'antigrav', 'ag']);

    logger.info(`Found ${appFiles.length} potential Antigravity applications`);

    // Generate .command file
    const commandFilePath = path.join(os.homedir(), 'Desktop', 'Antigravity-with-CDP.command');

    try {
      const commandContent = this.generateMacCommandScript(appFiles[0] || 'Antigravity');
      fs.writeFileSync(commandFilePath, commandContent, { mode: 0o755 });
      patchedPaths.push(commandFilePath);
      logger.info(`Created .command file: ${commandFilePath}`);
    } catch (error) {
      const errorMessage = `Failed to create .command file: ${error instanceof Error ? error.message : String(error)}`;
      errors.push(errorMessage);
      logger.error(errorMessage);
    }

    // Offer .zshrc alias
    const zshrcPath = path.join(os.homedir(), '.zshrc');
    try {
      if (fs.existsSync(zshrcPath)) {
        const zshrcContent = fs.readFileSync(zshrcPath, 'utf8');

        // Check if alias already exists
        if (!zshrcContent.includes('alias antigravity')) {
          const aliasLine = `\n# Antigravity Nova alias\nalias antigravity='open -a Antigravity --args --remote-debugging-port=${this.cdpPort}'\n`;
          fs.appendFileSync(zshrcPath, aliasLine);
          patchedPaths.push(zshrcPath);
          logger.info(`Added alias to .zshrc`);
        } else {
          logger.info(`Alias already exists in .zshrc`);
        }
      }
    } catch (error) {
      const errorMessage = `Failed to update .zshrc: ${error instanceof Error ? error.message : String(error)}`;
      errors.push(errorMessage);
      logger.warn(errorMessage);
    }

    return {
      success: patchedPaths.length > 0,
      message: `Created ${patchedPaths.length} launcher patch(es)`,
      patchedPaths,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  /**
   * Find macOS .app bundles matching Antigravity
   */
  private findMacApps(directories: string[], keywords: string[]): string[] {
    const results: string[] = [];

    for (const dir of directories) {
      if (!fs.existsSync(dir)) {
        continue;
      }

      try {
        const files = fs.readdirSync(dir);
        for (const file of files) {
          if (file.toLowerCase().endsWith('.app')) {
            const baseName = file.replace(/\.app$/i, '').toLowerCase();
            if (keywords.some(kw => baseName.includes(kw))) {
              results.push(path.join(dir, file));
            }
          }
        }
      } catch (error) {
        logger.warn(`Error reading directory ${dir}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    return results;
  }

  /**
   * Generate macOS .command script content
   */
  private generateMacCommandScript(appName: string): string {
    return `#!/bin/bash
# Antigravity Nova Launcher with CDP
# Generated by Nova Extension

open -a "${appName}" --args --remote-debugging-port=${this.cdpPort}

echo "Antigravity started with CDP on port ${this.cdpPort}"
echo "Press any key to close..."
read -n 1
`;
  }

  /**
   * Linux: Generate .sh file and patch .desktop file
   */
  private async patchLinux(): Promise<PatchResult> {
    const patchedPaths: string[] = [];
    const errors: string[] = [];

    // Search for .desktop files
    const desktopPaths = [
      path.join(os.homedir(), '.local', 'share', 'applications'),
      '/usr/share/applications',
    ];

    const desktopFiles = this.findLinuxDesktopFiles(desktopPaths, ['antigravity', 'antigrav', 'ag']);

    logger.info(`Found ${desktopFiles.length} potential Antigravity .desktop files`);

    // Generate .sh launcher
    const shFilePath = path.join(os.homedir(), 'Desktop', 'antigravity-cdp.sh');

    try {
      const shContent = this.generateLinuxShScript();
      fs.writeFileSync(shFilePath, shContent, { mode: 0o755 });
      patchedPaths.push(shFilePath);
      logger.info(`Created .sh launcher: ${shFilePath}`);
    } catch (error) {
      const errorMessage = `Failed to create .sh file: ${error instanceof Error ? error.message : String(error)}`;
      errors.push(errorMessage);
      logger.error(errorMessage);
    }

    // Patch .desktop files
    for (const desktopFile of desktopFiles) {
      try {
        const success = await this.patchLinuxDesktopFile(desktopFile);
        if (success) {
          patchedPaths.push(desktopFile);
          logger.info(`Patched .desktop file: ${desktopFile}`);
        }
      } catch (error) {
        const errorMessage = `Failed to patch ${desktopFile}: ${error instanceof Error ? error.message : String(error)}`;
        errors.push(errorMessage);
        logger.warn(errorMessage);
      }
    }

    return {
      success: patchedPaths.length > 0,
      message: `Created ${patchedPaths.length} launcher patch(es)`,
      patchedPaths,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  /**
   * Find Linux .desktop files matching Antigravity
   */
  private findLinuxDesktopFiles(directories: string[], keywords: string[]): string[] {
    const results: string[] = [];

    for (const dir of directories) {
      if (!fs.existsSync(dir)) {
        continue;
      }

      try {
        const files = fs.readdirSync(dir);
        for (const file of files) {
          if (file.toLowerCase().endsWith('.desktop')) {
            const baseName = file.replace(/\.desktop$/i, '').toLowerCase();
            if (keywords.some(kw => baseName.includes(kw))) {
              results.push(path.join(dir, file));
            }
          }
        }
      } catch (error) {
        logger.warn(`Error reading directory ${dir}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    return results;
  }

  /**
   * Generate Linux .sh script content
   */
  private generateLinuxShScript(): string {
    return `#!/bin/bash
# Antigravity Nova Launcher with CDP
# Generated by Nova Extension

# Find Antigravity executable (adjust path if needed)
if [ -f "/usr/bin/antigravity" ]; then
    EXEC_PATH="/usr/bin/antigravity"
elif [ -f "/usr/local/bin/antigravity" ]; then
    EXEC_PATH="/usr/local/bin/antigravity"
else
    echo "Antigravity executable not found. Please specify the path manually."
    exit 1
fi

# Start Antigravity with CDP port
$EXEC_PATH --remote-debugging-port=${this.cdpPort} &

echo "Antigravity started with CDP on port ${this.cdpPort}"
`;
  }

  /**
   * Patch a Linux .desktop file's Exec line
   */
  private async patchLinuxDesktopFile(desktopFilePath: string): Promise<boolean> {
    try {
      let content = fs.readFileSync(desktopFilePath, 'utf8');

      // Check if already has debugging port
      if (content.includes('--remote-debugging-port')) {
        logger.info(`Desktop file already has debugging port: ${desktopFilePath}`);
        return true;
      }

      // Find and update Exec line
      const lines = content.split('\n');
      let modified = false;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith('Exec=') && !line.includes('--remote-debugging-port')) {
          lines[i] = `${line} --remote-debugging-port=${this.cdpPort}`;
          modified = true;
          logger.info(`Updated Exec line: ${line} -> ${lines[i]}`);
          break;
        }
      }

      if (modified) {
        fs.writeFileSync(desktopFilePath, lines.join('\n'));
        return true;
      }

      return false;
    } catch (error) {
      logger.error(`Error patching desktop file ${desktopFilePath}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /**
   * Get the CDP port being used
   */
  public getCdpPort(): number {
    return this.cdpPort;
  }

  /**
   * Set a custom CDP port
   */
  public setCdpPort(port: number): void {
    this.cdpPort = port;
  }
}
