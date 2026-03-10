# Nova - Intelligent Auto-Accept Engine for Google Antigravity IDE

<!-- PROJECT BADGES -->

[![Version](https://img.shields.io/badge/version-1.0.0-blue)](https://marketplace.visualstudio.com/items/nova-auto-accept)
[![VS Code](https://img.shields.io/badge/VS%20Code-%3E%201.85.0-green)](https://code.visualstudio.com/)
[![License](https://img.shields.io/badge/license-MIT-orange)](LICENSE)

---

## Hero Banner

<p align="center">
  <img src="media/nova-icon.png" alt="Nova Logo" width="128" height="128"/>
</p>

**Nova** is an intelligent auto-accept engine designed specifically for Google Antigravity IDE. It monitors AI agent dialogs and automatically accepts legitimate commands while blocking dangerous operations through a sophisticated 4-tier risk assessment system.

Nova operates entirely through Chrome DevTools Protocol (CDP), injecting a lightweight DOM script into Antigravity's renderer process to detect and interact with accept buttons—all without requiring UI automation tools or accessibility APIs.

---

## One-Liner Pitch

> **Nova automatically accepts safe AI agent commands in Google Antigravity IDE while blocking dangerous operations—enabling truly hands-free coding sessions.**

---

## Feature Comparison Table

| Feature | Nova | yazanbaker94 | pesosz | AUTO-ALL | EvanDbg | RendezvousP | NextCortex | knarfy | fhgffy |
|---------|:----:|:------------:|:------:|:--------:|:-------:|:-----------:|:----------:|:------:|:------:|
| **CDP-based Injection** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **4-Tier Risk Assessment** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Loop Detection** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Quota Watching** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Shadow DOM Support** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Production Guard** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Banned Commands** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Real-time Dashboard** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Multi-mode Operation** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Regex Pattern Support** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Auto-expand Collapsed** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Session Statistics** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Status Bar Indicator** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Configurable Cooldowns** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **VS Code Commands** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

---

## Architecture Diagram Description

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              VSCode Host Process                             │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐      │
│  │   CDP Engine    │────▶│    Target       │────▶│   Injection     │      │
│  │   (WebSocket)  │     │   Manager       │     │   Manager       │      │
│  └────────┬────────┘     └─────────────────┘     └────────┬────────┘      │
│           │                                                │                │
│           │         Chrome DevTools Protocol               │                │
│           │         (localhost:9333)                       │                │
│           │                                                ▼                │
│           │                                    ┌─────────────────────────┐ │
│           │                                    │   Antigravity Renderer  │ │
│           │                                    │   (Chromium Process)   │ │
│           │                                    ├─────────────────────────┤ │
│           │                                    │  ┌───────────────────┐  │ │
│           │                                    │  │  Nova Inject.js   │  │ │
│           │                                    │  │  ┌─────────────┐  │  │ │
│           │                                    │  │  │ Button       │  │  │ │
│           │                                    │  │  │ Scanner      │  │  │ │
│           │                                    │  │  └─────────────┘  │  │ │
│           │                                    │  │  ┌─────────────┐  │  │ │
│           │                                    │  │  │ Scope Lock   │  │  │ │
│           │                                    │  │  │              │  │  │ │
│           │                                    │  │  └─────────────┘  │  │ │
│           │                                    │  │  ┌─────────────┐  │  │ │
│           │                                    │  │  │ Loop        │  │  │ │
│           │                                    │  │  │ Detector    │  │  │ │
│           │                                    │  │  └─────────────┘  │  │ │
│           │                                    │  └───────────────────┘  │ │
│           │                                    └─────────────────────────┘ │
│           │                                                      ▲          │
│           │                                                      │          │
│           ▼                                                      │          │
│  ┌──────────────────────────────────────────────────────────────┐ │          │
│  │                    Intelligence Layer                        │ │          │
│  │  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────┐  │ │          │
│  │  │  Command Intel  │  │  Loop Detector  │  │ Quota       │  │ │          │
│  │  │  (Risk Engine)  │  │                 │  │ Watcher    │  │ │          │
│  │  └─────────────────┘  └─────────────────┘  └─────────────┘  │          │
│  └────────────────────────────────────────────────────────────────┘          │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │                         UI Layer                                     │    │
│  │  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌───────────┐  │    │
│  │  │  Dashboard  │  │  Status Bar │  │ Setup       │  │  Command  │  │    │
│  │  │  (WebView)  │  │             │  │ Wizard      │  │  Palette  │  │    │
│  │  └─────────────┘  └─────────────┘  └─────────────┘  └───────────┘  │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Component Descriptions

| Component | Description |
|-----------|-------------|
| **CDP Engine** | Manages WebSocket connections to Antigravity's Chrome DevTools Protocol endpoint. Handles port discovery, reconnection, and message routing. |
| **Target Manager** | Discovers and tracks CDP targets (pages, workers) and monitors for context creation/destruction. |
| **Injection Manager** | Injects the Nova DOM script into Antigravity's renderer process using CDP's `Page.addScriptToEvaluateOnNewDocument`. |
| **Nova Inject (DOM)** | Runs inside Antigravity's renderer. Scans for accept buttons using TreeWalker, observes DOM mutations, and performs auto-clicks. |
| **Command Intel** | 4-tier risk assessment engine (CRITICAL/HIGH/MEDIUM/LOW) that evaluates command safety before allowing auto-accept. |
| **Loop Detector** | Monitors for repetitive command patterns and pauses auto-accept when loops are detected. |
| **Quota Watcher** | Tracks API quota usage and pauses auto-accept when approaching limits. |
| **Dashboard** | WebView-based real-time dashboard showing session statistics, command logs, and configuration. |
| **Status Bar** | VS Code status bar item showing current mode (ON/OFF/SMART) and connection status. |

---

## Installation

### Prerequisites

- **VS Code** 1.85.0 or later
- **Google Antigravity IDE** running with remote debugging enabled
- **Node.js** 18+ (for development)

### Step 1: Install the Extension

**Option A: From VS Code Marketplace**
1. Open VS Code
2. Go to Extensions (`Ctrl+Shift+X` / `Cmd+Shift+X`)
3. Search for "Nova Auto-Accept"
4. Click **Install**

**Option B: From VSIX Package**
```bash
cd /path/to/nova-auto-accept
npm install
npm run package
code --install-extension nova-auto-accept-1.0.0.vsix
```

**Option C: Development Installation**
```bash
cd /path/to/nova-auto-accept
npm install
npm run build
# Press F5 to launch a new VS Code window with the extension
```

### Step 2: Configure Antigravity for Remote Debugging

Ensure Antigravity is launched with remote debugging enabled. Nova will automatically discover the CDP port.

If using a custom port, configure it in VS Code settings:

```json
{
  "nova.cdpPort": 9333
}
```

### Step 3: Activate Nova

1. Open the **Command Palette** (`Ctrl+Shift+P` / `Cmd+Shift+P`)
2. Type `Nova: Toggle Auto-Accept` and press Enter
3. Or use the keyboard shortcut: `Ctrl+Alt+Shift+N` / `Cmd+Alt+Shift+N`

Nova will:
- Connect to Antigravity via CDP
- Inject the DOM script into the renderer
- Begin monitoring for accept buttons

---

## Configuration Reference

Nova offers extensive configuration options via VS Code settings.

### General Settings

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| [`nova.enabled`](#) | boolean | `true` | Enable or disable the Nova auto-accept engine |
| [`nova.mode`](#) | string | `"auto"` | Operating mode: `auto` (accept all), `prompt` (confirm), `disabled` |

### CDP Connection

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| [`nova.cdpPort`](#) | number | `9333` | Primary CDP WebSocket port for target discovery |
| [`nova.cdpPortFallbacks`](#) | number[] | `[9000, 9001, 9002, 9003, 9004, 9005, 9222]` | Fallback CDP ports if primary fails |
| [`nova.heartbeatIntervalMs`](#) | number | `5000` | CDP connection heartbeat interval (ms) |
| [`nova.targetDiscoveryIntervalMs`](#) | number | `2000` | Interval to scan for new CDP targets |

### Safety & Risk Assessment

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| [`nova.bannedCommands`](#) | string[] | *(see below)* | Commands that should never be auto-accepted |
| [`nova.bannedCommandsRegex`](#) | string | `""` | Regular expression pattern for banned commands |
| [`nova.requireConfirmationForHighRisk`](#) | boolean | `true` | Require user confirmation for HIGH risk commands |
| [`nova.blockProductionCommands`](#) | boolean | `true` | Block commands affecting production environments |

### Loop & Quota Protection

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| [`nova.loopDetection`](#) | boolean | `true` | Enable detection of repetitive command patterns |
| [`nova.loopThreshold`](#) | number | `3` | Repeated commands within window to trigger loop detection |
| [`nova.loopWindowSeconds`](#) | number | `30` | Time window (seconds) for loop detection |
| [`nova.quotaPauseThreshold`](#) | number | `100` | Pause auto-accept when quota reaches this % |
| [`nova.quotaWarnThreshold`](#) | number | `80` | Warn when quota reaches this % |
| [`nova.quotaPollIntervalMs`](#) | number | `1000` | Interval to poll for quota updates |

### Timing & Performance

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| [`nova.clickCooldownMs`](#) | number | `500` | Cooldown between auto-accepted clicks (ms) |
| [`nova.globalThrottleMs`](#) | number | `100` | Global throttle for CDP operations (ms) |
| [`nova.mutationDelayMs`](#) | number | `50` | Delay after DOM mutations (ms) |
| [`nova.pollIntervalMs`](#) | number | `100` | Poll interval for dialog/button presence (ms) |

### User Interface

| Setting | Type | Default | Description |
|---------|------|---------|-------------|
| [`nova.showDashboardOnStart`](#) | boolean | `false` | Show Nova dashboard on VS Code start |
| [`nova.soundOnBlock`](#) | boolean | `false` | Play sound when command is blocked |
| [`nova.notificationLevel`](#) | string | `"info"` | Notification verbosity: `none`, `error`, `warn`, `info` |

### Default Banned Commands

Nova blocks these critical commands by default:

```javascript
[
  'rm -rf /', 'rm -rf /*', 'rm -rf ~', 'rm -rf /tmp', 'rm -rf /var',
  'del /f /s /q', 'format c:', 'mkfs', 'dd if=/dev/zero',
  '> /dev/sda', 'shred -n', 'mv / /dev/null',
  'chmod -R 000', 'chown -R',
  ':(){:|:&};:', 'forkbomb',
  'powershell -Command "Remove-Item"', 'Invoke-WebRequest -Uri',
  'curl | sh', 'wget -O- | sh',
  'eval', 'exec', 'source ~/.bashrc'
]
```

---

## Troubleshooting FAQ

### Q1: Nova doesn't connect to Antigravity

**Symptoms:** Status bar shows "Disconnected", no auto-clicks occurring

**Solutions:**
1. Ensure Antigravity is running with remote debugging enabled
2. Check that the CDP port is accessible (default: 9333)
3. Verify firewall settings allow localhost connections
4. Try setting explicit port in settings:
   ```json
   {
     "nova.cdpPort": 9333,
     "nova.cdpPortFallbacks": [9222, 9223, 9224]
   }
   ```

### Q2: Accept buttons not being detected

**Symptoms:** Commands appear in Antigravity but Nova doesn't click accept

**Solutions:**
1. Check that Nova is enabled (`nova.enabled: true`)
2. Verify the correct mode is set (`nova.mode: "auto"`)
3. Check the Dashboard for detection logs
4. Ensure the button text matches Nova's patterns (accept, run, proceed, continue, approve, yes)
5. Try expanding collapsed sections manually first

### Q3: Dangerous commands being auto-accepted

**Symptoms:** `rm -rf /` or other dangerous commands are being accepted

**Solutions:**
1. Verify `nova.blockProductionCommands: true` is set
2. Check `nova.bannedCommands` includes dangerous patterns
3. Review the Dashboard session log for risk assessments
4. Set mode to `prompt` for manual confirmation:
   ```json
   {
     "nova.mode": "prompt"
   }
   ```

### Q4: Loop detection triggering too often

**Symptoms:** Nova pauses during normal operation

**Solutions:**
```json
{
  "nova.loopThreshold": 5,
  "nova.loopWindowSeconds": 60
}
```

### Q5: Quota watcher blocking operations

**Symptoms:** Nova pauses when quota is at 80-100%

**Solutions:**
```json
{
  "nova.quotaPauseThreshold": 95,
  "nova.quotaWarnThreshold": 90
}
```

### Q6: Performance issues / high CPU

**Symptoms:** VS Code becomes sluggish with Nova enabled

**Solutions:**
```json
{
  "nova.pollIntervalMs": 200,
  "nova.mutationDelayMs": 100,
  "nova.globalThrottleMs": 200
}
```

### Q7: Extension not loading

**Symptoms:** Nova commands not appearing in Command Palette

**Solutions:**
1. Reload VS Code: `Developer: Reload Window`
2. Check extension is installed: Extensions → Nova
3. Verify version compatibility (VS Code 1.85.0+)
4. Check output logs: View → Output → Nova

### Q8: Getting different behavior than expected

**Symptoms:** Commands being blocked/allowed unexpectedly

**Solutions:**
1. Open Dashboard and check Session Log for risk assessments
2. Review current settings: `nova.*` in VS Code settings.json
3. Use `Nova: Cycle Mode` to switch between OFF/ON/SMART
4. Check banned commands list hasn't been modified

---

## Keyboard Shortcuts

| Action | Windows/Linux | macOS |
|--------|---------------|-------|
| Cycle Mode | `Ctrl+Alt+Shift+N` | `Cmd+Alt+Shift+N` |
| Toggle Auto-Accept | `Ctrl+Shift+P` → "Nova: Toggle" | `Cmd+Shift+P` → "Nova: Toggle" |
| Open Dashboard | `Ctrl+Shift+P` → "Nova: Open Dashboard" | `Cmd+Shift+P` → "Nova: Open Dashboard" |

---

## License

MIT License - see [LICENSE](LICENSE) file for details.

---

## Contributing

Contributions are welcome! Please read our [contributing guidelines](.github/CONTRIBUTING.md) before submitting PRs.

---

## Support

- **Issues:** [GitHub Issues](https://github.com/nova-team/nova-auto-accept/issues)
- **Discussions:** [GitHub Discussions](https://github.com/nova-team/nova-auto-accept/discussions)

---

<p align="center">
  <sub>Built with ❤️ by the Nova Team</sub>
</p>
