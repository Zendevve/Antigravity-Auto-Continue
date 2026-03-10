import * as vscode from 'vscode';
import * as http from 'http';
import { logger } from '../utils/logger';
import { DEFAULT_CDP_PORT } from '../utils/constants';
import { LauncherPatcher, PatchResult } from './launcher-patcher';

/**
 * Setup Wizard state
 */
export interface SetupState {
  isFirstRun: boolean;
  cdpConnectionSuccessful: boolean;
  launcherPatched: boolean;
  setupCompleted: boolean;
}

/**
 * Setup notification actions
 */
export type SetupAction = 'autoFix' | 'manualSetup' | 'restart' | 'dismiss';

/**
 * SetupWizard - Handles first-run setup and CDP connection verification
 *
 * Features:
 * - First-run detection using globalState
 * - CDP connection attempt on first run
 * - Setup notification with auto-fix and manual options
 */
export class SetupWizard {
  private context: vscode.ExtensionContext;
  private patcher: LauncherPatcher;
  private readonly FIRST_RUN_KEY = 'nova.firstRun';
  private readonly SETUP_COMPLETED_KEY = 'nova.setupCompleted';

  constructor(context: vscode.ExtensionContext) {
    this.context = context;
    this.patcher = new LauncherPatcher(DEFAULT_CDP_PORT);
  }

  /**
   * Check if this is the first run of the extension
   */
  public isFirstRun(): boolean {
    const firstRun = this.context.globalState.get<boolean>(this.FIRST_RUN_KEY, true);
    logger.debug(`First run check: ${firstRun}`);
    return firstRun;
  }

  /**
   * Check if setup has been completed
   */
  public isSetupCompleted(): boolean {
    return this.context.globalState.get<boolean>(this.SETUP_COMPLETED_KEY, false);
  }

  /**
   * Mark that first run has been processed
   */
  public markFirstRunComplete(): void {
    this.context.globalState.update(this.FIRST_RUN_KEY, false);
    logger.info('First run flag marked as complete');
  }

  /**
   * Mark that setup has been completed
   */
  public markSetupCompleted(): void {
    this.context.globalState.update(this.SETUP_COMPLETED_KEY, true);
    logger.info('Setup marked as completed');
  }

  /**
   * Attempt CDP connection to verify Antigravity is properly configured
   * @returns true if connection successful, false otherwise
   */
  public async attemptCdpConnection(): Promise<boolean> {
    try {
      logger.info(`Attempting CDP connection on port ${DEFAULT_CDP_PORT}...`);

      // Try to connect to the CDP endpoint
      const response = await this.checkCdpEndpoint(DEFAULT_CDP_PORT);

      if (response) {
        logger.info('CDP connection successful!');
        return true;
      }

      logger.warn('CDP connection failed - no response from endpoint');
      return false;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.warn(`CDP connection error: ${errorMessage}`);
      return false;
    }
  }

  /**
   * Check if CDP endpoint is responding
   */
  private async checkCdpEndpoint(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const req = http.get(`http://localhost:${port}/json`, (res: http.IncomingMessage) => {
        let data = '';

        res.on('data', (chunk: string) => {
          data += chunk;
        });

        res.on('end', () => {
          if (res.statusCode === 200 && data.length > 0) {
            try {
              const json = JSON.parse(data);
              resolve(Array.isArray(json) && json.length > 0);
            } catch {
              resolve(false);
            }
          } else {
            resolve(false);
          }
        });
      });

      req.on('error', () => {
        resolve(false);
      });

      req.setTimeout(3000, () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  /**
   * Run the setup wizard
   * This should be called on extension activation
   */
  public async run(): Promise<SetupState> {
    const state: SetupState = {
      isFirstRun: this.isFirstRun(),
      cdpConnectionSuccessful: false,
      launcherPatched: false,
      setupCompleted: this.isSetupCompleted(),
    };

    // If setup already completed, skip
    if (state.setupCompleted) {
      logger.info('Setup already completed, skipping wizard');
      return state;
    }

    // If not first run, still try connection but don't show wizard
    if (!state.isFirstRun) {
      state.cdpConnectionSuccessful = await this.attemptCdpConnection();
      return state;
    }

    // First run - attempt CDP connection
    logger.info('Running first-run setup wizard...');
    state.cdpConnectionSuccessful = await this.attemptCdpConnection();

    if (state.cdpConnectionSuccessful) {
      // Connection works - setup is complete
      logger.info('CDP connection successful on first run');
      this.markFirstRunComplete();
      this.markSetupCompleted();
      state.setupCompleted = true;

      // Show success message
      vscode.window.showInformationMessage(
        'Nova: Connected to Antigravity successfully!',
        'OK'
      );
    } else {
      // Connection failed - show setup notification
      await this.showSetupNotification();
    }

    return state;
  }

  /**
   * Show setup notification with actions
   */
  private async showSetupNotification(): Promise<void> {
    const message = 'Nova: Cannot connect to Antigravity. Would you like to set up debugging?';

    const result = await vscode.window.showInformationMessage(
      message,
      {
        modal: false,
        detail: 'Antigravity needs to be launched with --remote-debugging-port=9333 for Nova to work.',
      },
      'Auto-Fix Launcher',
      'Manual Setup',
      'Dismiss'
    );

    switch (result) {
      case 'Auto-Fix Launcher':
        await this.handleAutoFix();
        break;
      case 'Manual Setup':
        await this.handleManualSetup();
        break;
      case 'Dismiss':
      default:
        logger.info('User dismissed setup notification');
        break;
    }

    // Mark first run as processed (even if user dismissed)
    this.markFirstRunComplete();
  }

  /**
   * Handle Auto-Fix Launcher action
   */
  private async handleAutoFix(): Promise<void> {
    logger.info('Running auto-fix launcher patch...');

    const result: PatchResult = await this.patcher.patch();

    if (result.success && result.patchedPaths && result.patchedPaths.length > 0) {
      // Show success and prompt to restart
      const restartMessage = `Successfully patched ${result.patchedPaths.length} launcher(s). Restart Antigravity to continue.`;

      const restartChoice = await vscode.window.showInformationMessage(
        restartMessage,
        'Restart Antigravity',
        'Later'
      );

      if (restartChoice === 'Restart Antigravity') {
        await this.handleRestart();
      }
    } else {
      // Auto-fix failed, offer manual setup
      const fallbackMessage = result.message || 'Auto-fix could not find Antigravity launchers.';

      const manualChoice = await vscode.window.showWarningMessage(
        fallbackMessage,
        'Try Manual Setup',
        'Dismiss'
      );

      if (manualChoice === 'Try Manual Setup') {
        await this.handleManualSetup();
      }
    }
  }

  /**
   * Handle Manual Setup action - opens documentation
   */
  private async handleManualSetup(): Promise<void> {
    logger.info('Opening manual setup documentation...');

    const docsUrl = 'https://github.com/your-repo/antigravity-nova#setup';

    // Try to open the URL
    try {
      await vscode.env.openExternal(vscode.Uri.parse(docsUrl));
    } catch (error) {
      logger.error(`Failed to open docs URL: ${error instanceof Error ? error.message : String(error)}`);
    }

    // Show instructions
    const instructions = await vscode.window.showInformationMessage(
      `Please follow the setup instructions. The CDP port is ${DEFAULT_CDP_PORT}.`,
      'I\'ve Set It Up',
      'Dismiss'
    );

    if (instructions === 'I\'ve Set It Up') {
      // Try connection again
      const connected = await this.attemptCdpConnection();

      if (connected) {
        this.markSetupCompleted();
        vscode.window.showInformationMessage('Nova: Connected successfully!');
      } else {
        vscode.window.showWarningMessage('Nova: Still cannot connect. Please check the setup.');
      }
    }
  }

  /**
   * Handle Restart action - prompts to restart Antigravity
   */
  private async handleRestart(): Promise<void> {
    logger.info('Prompting user to restart Antigravity...');

    const restartMessage = 'Please restart Antigravity now, then click "Check Connection" to verify.';

    const result = await vscode.window.showInformationMessage(
      restartMessage,
      'Check Connection',
      'Later'
    );

    if (result === 'Check Connection') {
      const connected = await this.attemptCdpConnection();

      if (connected) {
        this.markSetupCompleted();
        vscode.window.showInformationMessage('Nova: Connected successfully! Ready to use.');
      } else {
        vscode.window.showWarningMessage('Nova: Still cannot connect. Please ensure Antigravity is running with the debugging port.');
      }
    }
  }

  /**
   * Get the launcher patcher instance (for external use)
   */
  public getLauncherPatcher(): LauncherPatcher {
    return this.patcher;
  }

  /**
   * Manually trigger setup wizard (can be called from command palette)
   */
  public async triggerManualSetup(): Promise<void> {
    logger.info('Manually triggering setup wizard...');
    await this.showSetupNotification();
  }

  /**
   * Verify CDP connection and return status
   */
  public async verifyConnection(): Promise<boolean> {
    return await this.attemptCdpConnection();
  }
}
