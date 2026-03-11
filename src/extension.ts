/**
 * Nova Extension Entry Point
 *
 * This is the main activation entry point for the Antigravity Nova VS Code extension.
 * It initializes all components and wires them together.
 */

import {
  ExtensionContext,
  commands,
  window,
  Disposable,
} from 'vscode';

// Import utilities
import { logger } from './utils/logger';
import { NOVA_EXTENSION_NAME } from './utils/constants';

// Import configuration
import { settings, NovaMode } from './config/settings';

// Import core components
import { CdpEngine } from './core/cdp-engine';
import { TargetManager } from './core/target-manager';
import { InjectionManager } from './core/injection-manager';

// Import intelligence modules
import { commandIntel } from './intelligence/command-intel';
import { loopDetector, LoopDetectionResult } from './intelligence/loop-detector';
import { quotaWatcher } from './intelligence/quota-watcher';

// Import UI components
import { StatusBarManager, ConnectionState } from './ui/status-bar';
import { DashboardProvider, registerDashboard, DashboardState } from './ui/dashboard';

// Import onboarding
import { SetupWizard } from './onboarding/setup-wizard';

// ============================================================================
// Extension State
// ============================================================================

/**
 * Nova extension global state
 */
interface NovaState {
  /** Whether the extension is enabled */
  enabled: boolean;
  /** Current operation mode */
  mode: NovaMode;
  /** Whether auto-accept is paused (manually or by quota/loop) */
  paused: boolean;
  /** CDP port in use */
  port: number;
  /** Number of targets */
  targetCount: number;
  /** Total clicks accepted */
  clicksSaved: number;
  /** Total commands blocked */
  blockedCount: number;
  /** Quota used percentage */
  quotaUsed: number;
}

// Global state instance
let novaState: NovaState = {
  enabled: true,
  mode: 'SMART',
  paused: false,
  port: 0,
  targetCount: 0,
  clicksSaved: 0,
  blockedCount: 0,
  quotaUsed: 0,
};

// Extension context and disposables
let extensionContext: ExtensionContext;
let cdpEngine: CdpEngine | null = null;
let targetManager: TargetManager | null = null;
let injectionManager: InjectionManager | null = null;
let statusBarManager: StatusBarManager | null = null;
let dashboardProvider: DashboardProvider | null = null;
let setupWizard: SetupWizard | null = null;

// Event handler disposables
let eventDisposables: Disposable[] = [];

// ============================================================================
// Extension Activation
// ============================================================================

/**
 * Activate the Nova extension
 * This is called by VS Code when the extension is activated
 */
export async function activate(context: ExtensionContext): Promise<void> {
  extensionContext = context;

  logger.info(`=== ${NOVA_EXTENSION_NAME} Extension Activating ===`);

  try {
    // 1. Initialize logger (already initialized, but ensure it's ready)
    logger.info('Initializing logger...');

    // 2. Register all commands
    logger.info('Registering commands...');
    registerCommands(context);

    // 3. Register dashboard WebView provider
    logger.info('Registering dashboard...');
    dashboardProvider = registerDashboard(context.extensionUri);

    // 4. Initialize status bar manager
    logger.info('Initializing status bar...');
    statusBarManager = new StatusBarManager();

    // 5. Run setup wizard for first-run
    logger.info('Running setup wizard...');
    setupWizard = new SetupWizard(context);
    const setupState = await setupWizard.run();

    // 6. Initialize CDP engine
    logger.info('Initializing CDP engine...');
    cdpEngine = new CdpEngine();

    // 7. Initialize target manager
    logger.info('Initializing target manager...');
    targetManager = new TargetManager();

    // 8. Initialize injection manager
    logger.info('Initializing injection manager...');
    injectionManager = new InjectionManager();

    // 9. Initialize intelligence (already singletons, but ensure they're ready)
    logger.info('Initializing intelligence modules...');

    // 10. Wire up event handlers between components
    logger.info('Wiring event handlers...');
    wireEventHandlers(
      targetManager,
      injectionManager,
      commandIntel,
      loopDetector,
      quotaWatcher,
      statusBarManager,
      dashboardProvider
    );

    // 11. Connect to CDP and start
    if (setupState.cdpConnectionSuccessful || !setupState.isFirstRun) {
      await startNova();
    }

    // 12. Show dashboard on start if configured
    const config = settings.getAll();
    if (config.showDashboardOnStart) {
      commands.executeCommand('nova.openDashboard');
    }

    logger.info(`=== ${NOVA_EXTENSION_NAME} Extension Activated Successfully ===`);

  } catch (error) {
    logger.errorWithStack(`Failed to activate ${NOVA_EXTENSION_NAME}`, error as Error);
    window.showErrorMessage(`Failed to activate ${NOVA_EXTENSION_NAME}: ${error}`);
  }
}

/**
 * Start Nova automation
 */
async function startNova(): Promise<void> {
  if (!cdpEngine || !targetManager || !injectionManager) {
    logger.error('Cannot start Nova: components not initialized');
    return;
  }

  try {
    // Discover and connect to CDP
    const port = await cdpEngine.discoverPort();
    if (port === 0) {
      logger.warn('No CDP port discovered - will retry on target discovery');
      statusBarManager?.setConnectionState('disconnected');
    } else {
      novaState.port = port;
      statusBarManager?.setPort(port);
      logger.info(`CDP discovered on port ${port}`);
    }

    // Start target discovery
    targetManager.setPort(port || 9333);
    targetManager.startDiscovery();

    // Initialize injection manager with dependencies
    injectionManager.initialize(targetManager);

    // Inject into existing targets
    setTimeout(async () => {
      await injectionManager?.injectToAllTargets();
    }, 2000);

    // Start quota watcher
    quotaWatcher.start();

    // Update state
    statusBarManager?.setConnectionState('connected');
    updateDashboardState();

  } catch (error) {
    logger.error(`Failed to start Nova: ${error}`);
  }
}

/**
 * Wire event handlers between all components
 */
function wireEventHandlers(
  targetManager: TargetManager,
  injectionManager: InjectionManager,
  _commandIntel: typeof import('./intelligence/command-intel').commandIntel,
  loopDetector: typeof import('./intelligence/loop-detector').loopDetector,
  quotaWatcher: typeof import('./intelligence/quota-watcher').quotaWatcher,
  statusBarManager: StatusBarManager,
  _dashboardProvider: DashboardProvider
): void {
  // Clean up any existing disposables
  eventDisposables.forEach(d => d.dispose());
  eventDisposables = [];

  // ========================================================================
  // Target Manager Events
  // ========================================================================

  // Target added - inject script
  eventDisposables.push(
    targetManager.onTargetAdded(async (event) => {
      logger.info(`Target added: ${event.targetInfo.title}`);
      novaState.targetCount++;
      statusBarManager?.setTargets(novaState.targetCount);

      // Inject to new target
      const targets = (targetManager as any).targets;
      const targetState = targets?.get(event.webSocketUrl);
      if (targetState) {
        await injectionManager.injectToTarget(targetState);
      }

      updateDashboardState();
    })
  );

  // Target removed
  eventDisposables.push(
    targetManager.onTargetRemoved((event) => {
      logger.info(`Target removed: ${event.targetInfo.title}`);
      novaState.targetCount = Math.max(0, novaState.targetCount - 1);
      statusBarManager?.setTargets(novaState.targetCount);
      updateDashboardState();
    })
  );

  // Target state changed (heartbeat failure)
  eventDisposables.push(
    targetManager.onTargetStateChanged((event) => {
      if (!event.alive) {
        logger.warn(`Target lost heartbeat: ${event.webSocketUrl}`);
        statusBarManager?.setConnectionState('loop_paused');
      }
    })
  );

  // ========================================================================
  // CDP Engine Events - Listen for console events from injection
  // ========================================================================

  eventDisposables.push(
    targetManager.onEvent((event) => {
      handleCdpEvent(event);
    })
  );

  // ========================================================================
  // Loop Detector Events
  // ========================================================================

  eventDisposables.push(
    loopDetector.onLoopDetected((result: LoopDetectionResult) => {
      handleLoopDetected(result);
    })
  );

  // ========================================================================
  // Quota Watcher Events
  // ========================================================================

  eventDisposables.push(
    quotaWatcher.onQuotaLow((status) => {
      logger.warn(`Quota low: ${status.percentRemaining.toFixed(1)}%`);
      novaState.quotaUsed = status.used;
      novaState.paused = true;
      statusBarManager?.setConnectionState('quota_paused');
      updateDashboardState();
    })
  );

  eventDisposables.push(
    quotaWatcher.onQuotaExhausted(() => {
      logger.error('Quota exhausted!');
      novaState.paused = true;
      statusBarManager?.setConnectionState('quota_paused');
    })
  );

  // ========================================================================
  // Settings Change Events
  // ========================================================================

  eventDisposables.push(
    settings.onDidChange((newConfig) => {
      logger.info('Configuration changed, reloading...');
      handleConfigChange(newConfig);
    })
  );
}

/**
 * Handle CDP events from injected script
 * This is where we receive [NOVA] EVENT:CLICKED from the injection
 */
function handleCdpEvent(event: { method: string; params: Record<string, unknown> }): void {
  // Look for console.log messages from the injection
  if (event.method === 'Runtime.consoleAPICalled') {
    const params = event.params as { args?: Array<{ type?: string; value?: string }> };
    const args = params.args || [];

    for (const arg of args) {
      if (arg.type === 'string' && arg.value) {
        const message = arg.value;

        // Check for [NOVA] EVENT:CLICKED
        if (message.startsWith('[NOVA]')) {
          handleNovaEvent(message);
        }
      }
    }
  }
}

/**
 * Handle Nova-specific events from injection
 */
function handleNovaEvent(message: string): void {
  logger.debug(`Nova event: ${message}`);

  // Parse [NOVA] EVENT:CLICKED
  if (message.includes('EVENT:CLICKED')) {
    let commandText = 'unknown';
    let buttonText = 'confirm';

    try {
      // First try JSON format which is robust against spaces in commands
      const dataStr = message.substring(message.indexOf('EVENT:CLICKED') + 13).trim();
      if (dataStr.startsWith('{')) {
        const data = JSON.parse(dataStr);
        commandText = data.command || commandText;
        buttonText = data.button || buttonText;
      } else {
        // Fallback to legacy regex
        const commandMatch = message.match(/command[:\s]*([^\s]+)/i);
        const buttonMatch = message.match(/button[:\s]*([^\s]+)/i);
        commandText = commandMatch ? commandMatch[1] : 'unknown';
        buttonText = buttonMatch ? buttonMatch[1] : 'confirm';
      }
    } catch (e) {
      logger.error('Failed to parse CLICKED event data: ' + e);
    }

    // Feed into intelligence modules
    processClick(commandText, buttonText);
  }

  // Parse auto-accepted events
  if (message.includes('Auto-accepted')) {
    novaState.clicksSaved++;
    statusBarManager?.setClicksSaved(novaState.clicksSaved);
    updateDashboardState();
  }

  // Parse blocked events (case insensitive)
  if (message.toUpperCase().includes('BLOCKED')) {
    novaState.blockedCount++;
    updateDashboardState();
  }
}

/**
 * Process a click through the intelligence pipeline
 */
function processClick(commandText: string, buttonText: string): void {
  // 1. Assess with command intel
  const assessment = commandIntel.assess(commandText);

  // 2. Record with loop detector
  const loopResult = loopDetector.record('accept', commandText, buttonText);

  // 3. Handle based on risk level
  if (assessment.risk === 'CRITICAL') {
    // CRITICAL - always block
    logger.warn(`Blocked CRITICAL command: ${commandText}`);
    novaState.blockedCount++;
    window.showWarningMessage(`Command blocked: ${commandText.substring(0, 50)}...`);
  } else if (assessment.risk === 'HIGH' && settings.getAll().requireConfirmationForHighRisk) {
    // HIGH risk - require confirmation
    handleHighRiskConfirmation(commandText, buttonText);
  }

  // 4. Handle loop detection
  if (loopResult.detected) {
    handleLoopDetected(loopResult);
  }
}

/**
 * Handle HIGH risk command with confirmation dialog
 */
async function handleHighRiskConfirmation(commandText: string, _buttonText: string): Promise<void> {
  const message = `High-risk command detected:\n\n"${commandText.substring(0, 100)}..."\n\nDo you want to proceed?`;

  const result = await window.showWarningMessage(
    message,
    'Proceed',
    'Block',
    'Always Allow This'
  );

  if (result === 'Proceed') {
    logger.info(`User confirmed HIGH risk command: ${commandText.substring(0, 50)}`);
  } else if (result === 'Block') {
    logger.warn(`User blocked HIGH risk command: ${commandText.substring(0, 50)}`);
    novaState.blockedCount++;
  } else if (result === 'Always Allow This') {
    // Add to allowed list (simplified - would need proper implementation)
    logger.info(`User chose to always allow: ${commandText.substring(0, 50)}`);
  }

  updateDashboardState();
}

/**
 * Handle loop detection result
 */
function handleLoopDetected(result: LoopDetectionResult): void {
  logger.warn(`Loop detected: ${result.eventType} - ${result.message}`);

  // Pause auto-accept due to loop
  novaState.paused = true;
  statusBarManager?.setConnectionState('loop_paused');

  // Show notification with recommendations
  const recommendation = result.recommendations[0] || 'Check for errors in the automation';
  window.showWarningMessage(
    `Loop detected: ${result.message}\n\n${recommendation}`,
    'Resume',
    'View Details'
  ).then((selection) => {
    if (selection === 'Resume') {
      resumeNova();
    }
  });

  updateDashboardState();
}

/**
 * Handle configuration changes
 */
function handleConfigChange(newConfig: any): void {
  // Update mode if changed
  if (newConfig.mode && newConfig.mode !== novaState.mode) {
    novaState.mode = newConfig.mode;
    statusBarManager?.setMode(novaState.mode);
  }

  // Update enabled state if changed
  if (newConfig.enabled !== undefined && newConfig.enabled !== novaState.enabled) {
    novaState.enabled = newConfig.enabled;

    if (!novaState.enabled) {
      pauseNova();
    } else {
      resumeNova();
    }
  }

  // Update intelligence module configurations
  loopDetector.updateConfig({
    loopThreshold: newConfig.loopThreshold,
    loopWindowSeconds: newConfig.loopWindowSeconds,
  });

  quotaWatcher.updateConfig({
    quotaPollIntervalMs: newConfig.quotaPollIntervalMs,
    quotaWarnThreshold: newConfig.quotaWarnThreshold,
    quotaPauseThreshold: newConfig.quotaPauseThreshold,
  });
}

/**
 * Update dashboard with current state
 */
function updateDashboardState(): void {
  if (!dashboardProvider) return;

  const state: DashboardState = {
    connectionState: getConnectionState(),
    port: novaState.port,
    targetCount: novaState.targetCount,
    clicksSaved: novaState.clicksSaved,
    timeSaved: novaState.clicksSaved * 2, // Estimate: 2 seconds per click
    blockedCount: novaState.blockedCount,
    activeTargets: novaState.targetCount,
    quotaUsed: novaState.quotaUsed,
    quotaLimit: 100,
    loopDetected: loopDetector.getLoopStatus().isLooping,
    loopMessage: loopDetector.getLoopStatus().loopType || undefined,
    safetyChecksPassed: novaState.clicksSaved,
    safetyChecksFailed: novaState.blockedCount,
    injectionsBlocked: 0,
    activityLog: [],
  };

  dashboardProvider.updateState(state);
  dashboardProvider.updateViewState({
    isPaused: novaState.paused,
    isEnabled: novaState.enabled,
    mode: novaState.mode,
  });
}

/**
 * Get current connection state
 */
function getConnectionState(): ConnectionState {
  if (novaState.paused) {
    if (loopDetector.getLoopStatus().isLooping) {
      return 'loop_paused';
    }
    if (quotaWatcher.isPaused()) {
      return 'quota_paused';
    }
  }
  return novaState.targetCount > 0 ? 'connected' : 'disconnected';
}

// ============================================================================
// Command Handlers
// ============================================================================

/**
 * Register all extension commands
 */
function registerCommands(_context: ExtensionContext): void {
  // Toggle Nova on/off
  commands.registerCommand('nova.toggle', async () => {
    novaState.enabled = !novaState.enabled;

    if (novaState.enabled) {
      await resumeNova();
      window.showInformationMessage('Nova: Enabled');
    } else {
      await pauseNova();
      window.showInformationMessage('Nova: Disabled');
    }

    updateDashboardState();
  });

  // Cycle through modes
  commands.registerCommand('nova.cycleMode', async () => {
    const modes: NovaMode[] = ['OFF', 'ON', 'MULTI', 'SMART'];
    const currentIndex = modes.indexOf(novaState.mode);
    const nextIndex = (currentIndex + 1) % modes.length;
    novaState.mode = modes[nextIndex];

    statusBarManager?.setMode(novaState.mode);
    window.showInformationMessage(`Nova: Mode changed to ${novaState.mode}`);
    updateDashboardState();
  });

  // Open dashboard
  commands.registerCommand('nova.openDashboard', async () => {
    dashboardProvider?.show();
    updateDashboardState();
  });

  // Pause auto-accept
  commands.registerCommand('nova.pause', async () => {
    await pauseNova();
  });

  // Resume auto-accept
  commands.registerCommand('nova.resume', async () => {
    await resumeNova();
  });

  // Add banned command
  commands.registerCommand('nova.addBannedCommand', async (_command?: string) => {
    let command = _command;
    if (!command) {
      command = await window.showInputBox({
        prompt: 'Enter command or pattern to ban',
        placeHolder: 'e.g., rm -rf / or ^sudo.*$',
      });
    }

    if (command) {
      const config = settings.getAll();

      // Check if it's a regex pattern (contains special chars)
      if (/[.*+?^${}()|[\]\\]/.test(command)) {
        // Add as regex
        config.bannedCommandsRegex.push(command);
      } else {
        // Add as exact command
        config.bannedCommands.push(command);
      }

      // Update settings
      await extensionContext.workspaceState.update('bannedCommands', config.bannedCommands);
      await extensionContext.workspaceState.update('bannedCommandsRegex', config.bannedCommandsRegex);

      window.showInformationMessage(`Nova: Added "${command}" to banned list`);
    }
  });

  // Remove banned command
  commands.registerCommand('nova.removeBannedCommand', async () => {
    const config = settings.getAll();
    const allCommands = [...config.bannedCommands, ...config.bannedCommandsRegex];

    if (allCommands.length === 0) {
      window.showInformationMessage('Nova: No banned commands to remove');
      return;
    }

    const selected = await window.showQuickPick(allCommands, {
      placeHolder: 'Select command to remove from banned list',
    });

    if (selected) {
      // Remove from appropriate list
      const bannedIndex = config.bannedCommands.indexOf(selected);
      if (bannedIndex > -1) {
        config.bannedCommands.splice(bannedIndex, 1);
      } else {
        const regexIndex = config.bannedCommandsRegex.indexOf(selected);
        if (regexIndex > -1) {
          config.bannedCommandsRegex.splice(regexIndex, 1);
        }
      }

      await extensionContext.workspaceState.update('bannedCommands', config.bannedCommands);
      await extensionContext.workspaceState.update('bannedCommandsRegex', config.bannedCommandsRegex);

      window.showInformationMessage(`Nova: Removed "${selected}" from banned list`);
    }
  });

  // Run setup wizard
  commands.registerCommand('nova.runSetupWizard', async () => {
    if (setupWizard) {
      await setupWizard.triggerManualSetup();
    }
  });

  logger.info('All commands registered');
}

/**
 * Pause Nova automation
 */
async function pauseNova(): Promise<void> {
  novaState.paused = true;
  statusBarManager?.setConnectionState('loop_paused');

  // Stop target discovery
  targetManager?.stopDiscovery();

  window.showInformationMessage('Nova: Auto-accept paused');
  updateDashboardState();
}

/**
 * Resume Nova automation
 */
async function resumeNova(): Promise<void> {
  novaState.paused = false;

  // Resume loop detector
  loopDetector.clear();

  // Resume quota watcher
  quotaWatcher.resume();

  // Restart target discovery
  targetManager?.startDiscovery();

  // Re-inject to targets
  setTimeout(async () => {
    await injectionManager?.injectToAllTargets();
  }, 1000);

  statusBarManager?.setConnectionState(novaState.targetCount > 0 ? 'connected' : 'disconnected');

  window.showInformationMessage('Nova: Auto-accept resumed');
  updateDashboardState();
}

// ============================================================================
// Extension Deactivation
// ============================================================================

/**
 * Deactivate the Nova extension
 * This is called by VS Code when the extension is deactivated
 */
export async function deactivate(): Promise<void> {
  logger.info(`=== ${NOVA_EXTENSION_NAME} Extension Deactivating ===`);

  try {
    // 1. Clean up event handlers
    logger.info('Cleaning up event handlers...');
    eventDisposables.forEach(d => d.dispose());
    eventDisposables = [];

    // 2. Stop quota watcher
    logger.info('Stopping quota watcher...');
    quotaWatcher.dispose();

    // 3. Stop target discovery
    logger.info('Stopping target discovery...');
    targetManager?.stopDiscovery();

    // 4. Dispose target manager
    logger.info('Disposing target manager...');
    targetManager?.dispose();

    // 5. Dispose injection manager
    logger.info('Disposing injection manager...');
    injectionManager?.dispose();

    // 6. Dispose CDP engine
    logger.info('Disconnecting CDP...');
    cdpEngine?.dispose();

    // 7. Dispose status bar
    logger.info('Disposing status bar...');
    statusBarManager?.dispose();

    // 8. Dispose dashboard
    logger.info('Disposing dashboard...');
    dashboardProvider?.dispose();

    // 9. Dispose setup wizard
    logger.info('Disposing setup wizard...');
    setupWizard = null;

    // 10. Dispose settings
    logger.info('Disposing settings...');
    settings.dispose();

    // 11. Dispose logger
    logger.info('Disposing logger...');
    logger.dispose();

    logger.info(`=== ${NOVA_EXTENSION_NAME} Extension Deactivated ===`);

  } catch (error) {
    logger.error(`Error during deactivation: ${error}`);
  }
}
