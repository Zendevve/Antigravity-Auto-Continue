/**
 * Nova Dashboard WebView Provider
 *
 * Provides the sidebar dashboard for monitoring and controlling Nova's automation.
 * Implements WebviewViewProvider for VS Code sidebar integration.
 */

import { WebviewView, WebviewViewProvider, Webview, Disposable, window, Uri, CancellationToken, WebviewViewResolveContext, commands } from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

/**
 * Dashboard state interface - received from the extension
 */
export interface DashboardState {
  // Connection info
  connectionState: 'connected' | 'disconnected' | 'loop_paused' | 'quota_paused';
  port: number;
  targetCount: number;

  // Statistics
  clicksSaved: number;
  timeSaved: number; // in seconds
  blockedCount: number;
  activeTargets: number;

  // Quota
  quotaUsed: number;
  quotaLimit: number;

  // Loop detection
  loopDetected: boolean;
  loopMessage?: string;

  // Safety stats
  safetyChecksPassed: number;
  safetyChecksFailed: number;
  injectionsBlocked: number;

  // Activity feed
  activityLog: ActivityEntry[];
}

/**
 * Activity log entry
 */
export interface ActivityEntry {
  id: string;
  timestamp: number;
  type: 'click' | 'block' | 'loop' | 'quota' | 'injection' | 'error' | 'info';
  message: string;
  target?: string;
}

/**
 * Dashboard view state for the webview
 */
export interface DashboardViewState {
  isPaused: boolean;
  isEnabled: boolean;
  mode: 'OFF' | 'ON' | 'MULTI' | 'SMART';
}

/**
 * DashboardProvider - WebView provider for the Nova sidebar dashboard
 *
 * Displays:
 * - Connection status (dot + port + targets)
 * - 2x2 stat grid (clicks saved, time saved, active targets, blocked)
 * - Loop alert banner (hidden by default)
 * - Quota gauge (SVG circular)
 * - Live activity feed (scrollable, max 50 entries)
 * - Safety stats section
 *
 * Handles communication:
 * - Receives postMessage updates every 2s from extension
 * - Sends toggle/pause/resume/add-banned messages back
 */
export class DashboardProvider implements WebviewViewProvider {
  private webviewView: WebviewView | undefined;
  private readonly extensionUri: Uri;
  private disposables: Disposable[] = [];
  private currentState: DashboardState | null = null;
  private viewState: DashboardViewState = {
    isPaused: false,
    isEnabled: false,
    mode: 'OFF'
  };
  private nonce: string = '';

  /**
   * Create a new DashboardProvider
   * @param extensionUri The URI of the extension
   */
  constructor(extensionUri: Uri) {
    this.extensionUri = extensionUri;
  }

  /**
   * Generate a random nonce for CSP
   */
  private generateNonce(): string {
    let nonce = '';
    const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 32; i++) {
      nonce += charset.charAt(Math.floor(Math.random() * charset.length));
    }
    return nonce;
  }

  /**
   * Resolve a local resource URI
   * @param webview The webview
   * @param filePath The file path relative to extension root
   */
  private resolveResource(webview: Webview, filePath: string): Uri {
    return webview.asWebviewUri(
      Uri.file(path.join(this.extensionUri.fsPath, filePath))
    );
  }

  /**
   * Resolve the HTML content for the webview
   */
  private resolveHtml(webview: Webview): string {
    this.nonce = this.generateNonce();

    // Get URIs for resources
    const stylesUri = this.resolveResource(webview, 'src/ui/dashboard.css');
    const scriptUri = this.resolveResource(webview, 'src/ui/dashboard-client.js');

    // Read the HTML template
    const htmlPath = path.join(this.extensionUri.fsPath, 'src/ui/dashboard.html');

    try {
      let html = fs.readFileSync(htmlPath, 'utf-8');

      // Inject CSP nonce and resource URIs
      html = html
        .replace(/__NONCE__/g, this.nonce)
        .replace(/__STYLES_URI__/g, stylesUri.toString())
        .replace(/__SCRIPT_URI__/g, scriptUri.toString());

      return html;
    } catch (error) {
      // Fallback HTML if file doesn't exist
      return this.getFallbackHtml(webview);
    }
  }

  /**
   * Fallback HTML if dashboard.html doesn't exist
   */
  private getFallbackHtml(webview: Webview): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:;">
  <link href="${this.resolveResource(webview, 'src/ui/dashboard.css')}" rel="stylesheet">
  <title>Nova Dashboard</title>
</head>
<body>
  <div class="dashboard">
    <div class="connection-header">
      <span class="connection-dot disconnected"></span>
      <span class="port">Port: --</span>
      <span class="targets">Targets: --</span>
    </div>

    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-value">0</div>
        <div class="stat-label">Clicks Saved</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">0s</div>
        <div class="stat-label">Time Saved</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">0</div>
        <div class="stat-label">Active Targets</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">0</div>
        <div class="stat-label">Blocked</div>
      </div>
    </div>

    <div class="loop-alert hidden">
      <span class="alert-icon">⚠️</span>
      <span class="alert-message">Loop detected!</span>
    </div>

    <div class="quota-section">
      <div class="quota-gauge">
        <svg viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="40" fill="none" stroke="var(--vscode-editorWidget-background)" stroke-width="8"/>
          <circle cx="50" cy="50" r="40" fill="none" stroke="var(--vscode-progressBar-background)" stroke-width="8" stroke-dasharray="251.2" stroke-dashoffset="251.2" transform="rotate(-90 50 50)"/>
        </svg>
        <div class="quota-text">0%</div>
      </div>
      <div class="quota-label">Quota Used</div>
    </div>

    <div class="activity-section">
      <h3>Activity Feed</h3>
      <div class="activity-feed" id="activity-feed">
        <div class="activity-empty">No activity yet</div>
      </div>
    </div>

    <div class="safety-section">
      <h3>Safety Stats</h3>
      <div class="safety-stats">
        <div class="safety-stat">
          <span class="safety-value">0</span>
          <span class="safety-label">Checks Passed</span>
        </div>
        <div class="safety-stat">
          <span class="safety-value">0</span>
          <span class="safety-label">Checks Failed</span>
        </div>
        <div class="safety-stat">
          <span class="safety-value">0</span>
          <span class="safety-label">Injections Blocked</span>
        </div>
      </div>
    </div>
  </div>

  <script src="${this.resolveResource(webview, 'src/ui/dashboard-client.js')}"></script>
</body>
</html>`;
  }

  /**
   * Called when the webview view is resolved
   */
  public resolveWebviewView(
    webviewView: WebviewView,
    _context: WebviewViewResolveContext,
    _token: CancellationToken
  ): void {
    this.webviewView = webviewView;

    // Configure webview
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        Uri.file(path.join(this.extensionUri.fsPath, 'src/ui'))
      ]
    };

    // Set up message handling
    webviewView.webview.onDidReceiveMessage(
      (message: { type: string; payload?: unknown }) => {
        this.handleMessage(message);
      },
      undefined,
      this.disposables
    );

    // Set HTML content
    webviewView.webview.html = this.resolveHtml(webviewView.webview);
  }

  /**
   * Handle messages from the webview
   */
  private async handleMessage(message: { type: string; payload?: unknown }): Promise<void> {
    switch (message.type) {
      case 'toggle':
        // Toggle Nova on/off
        await commands.executeCommand('nova.toggle');
        break;

      case 'pause':
        // Pause Nova
        await commands.executeCommand('nova.pause');
        break;

      case 'resume':
        // Resume Nova
        await commands.executeCommand('nova.resume');
        break;

      case 'add-banned':
        // Add a domain to the banned list
        const domain = message.payload as string;
        await commands.executeCommand('nova.addBanned', domain);
        break;

      case 'requestState':
        // Client requested initial state
        this.sendStateToClient();
        break;

      default:
        console.log('[Nova Dashboard] Unknown message type:', message.type);
    }
  }

  /**
   * Send current state to the webview client
   */
  private sendStateToClient(): void {
    if (this.webviewView) {
      this.webviewView.webview.postMessage({
        type: 'state',
        state: this.currentState,
        viewState: this.viewState
      });
    }
  }

  /**
   * Update the dashboard state
   * Called by the extension when state changes
   */
  public updateState(state: DashboardState): void {
    this.currentState = state;

    // Send to webview if available
    if (this.webviewView) {
      this.webviewView.webview.postMessage({
        type: 'state',
        state: state,
        viewState: this.viewState
      });
    }
  }

  /**
   * Update the view state (pause/enable status)
   */
  public updateViewState(viewState: Partial<DashboardViewState>): void {
    this.viewState = { ...this.viewState, ...viewState };

    // Send to webview if available
    if (this.webviewView) {
      this.webviewView.webview.postMessage({
        type: 'viewState',
        viewState: this.viewState
      });
    }
  }

  /**
   * Show the dashboard view
   */
  public show(): void {
    if (this.webviewView) {
      this.webviewView.show();
    }
  }

  /**
   * Dispose of resources
   */
  public dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables = [];
  }
}

/**
 * Register the dashboard with VS Code
 * @param extensionUri The URI of the extension
 * @returns The dashboard provider
 */
export function registerDashboard(extensionUri: Uri): DashboardProvider {
  const provider = new DashboardProvider(extensionUri);

  // Register the webview view provider
  window.registerWebviewViewProvider(
    'nova.dashboard',
    provider
  );

  return provider;
}
