# Changelog

All notable changes to Nova will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.0.0] - 2026-03-09

### Added

#### Core Engine
- **CDP Engine** - WebSocket-based Chrome DevTools Protocol connection manager
  - Automatic port discovery with fallback cascade (9333 → 9000-9005 → 9222)
  - Process sniffing for Antigravity debugging port detection
  - Heartbeat mechanism for connection health monitoring
  - Automatic reconnection with exponential backoff
  - Target discovery for tracking page/context lifecycle

- **Injection Manager** - DOM script injection system
  - Script injection via `Page.addScriptToEvaluateOnNewDocument`
  - Context destruction detection with automatic re-injection
  - Event bridge for communication between injected script and extension

- **Target Manager** - CDP target lifecycle management
  - Monitors for new/closed CDP targets
  - Tracks execution context creation and destruction
  - Emits events for UI updates

#### Intelligence Layer
- **Command Intel** - 4-tier risk assessment engine
  - CRITICAL: Never auto-accept (destructive commands like `rm -rf /`)
  - HIGH: Require confirmation (sudo operations, system changes)
  - MEDIUM: Warn but auto-accept (package installs, git pushes)
  - LOW: Silent accept (safe operations)
  - Production environment detection and blocking
  - Session logging with 500-entry history
  - Real-time statistics (accepted/blocked/confirmed counts)

- **Loop Detector** - Repetitive command pattern detection
  - Configurable threshold (default: 3 commands)
  - Configurable time window (default: 30 seconds)
  - Automatic pause when loop detected
  - Visual notification on loop detection

- **Quota Watcher** - API quota monitoring
  - Configurable pause threshold (default: 100%)
  - Configurable warning threshold (default: 80%)
  - Periodic polling for quota updates

#### Injection Script (DOM)
- **Scope Lock** - Agent panel detection
  - Priority-based selector matching (`[data-agent-panel]`, `.agent-panel`, etc.)
  - Fallback panel ancestor detection
  - Document.body fallback with warning

- **Button Scanner** - TreeWalker-based button detection
  - Priority-based pattern matching (accept > run > allow > proceed > continue > approve > retry > yes)
  - Visibility and enabled state checking
  - Per-element cooldown tracking
  - Reject pattern filtering (reject, deny, cancel, stop, abort, dismiss)

- **Shadow DOM Support** - Deep DOM scanning
  - Recursive shadow DOM piercing
  - Nested shadow root traversal

- **Auto-Expand** - Collapsed section handling
  - aria-expanded attribute detection
  - Pattern-based expand button detection (show more, expand, load more, etc.)

- **Click Handling** - Safe automation
  - Global throttle between clicks
  - Element-level cooldown tracking
  - Event logging via console bridge

#### User Experience
- **Dashboard** - WebView-based control panel
  - Real-time session statistics
  - Command log with risk levels
  - Mode toggle (ON/OFF/SMART)
  - Configuration viewer
  - Connection status display

- **Status Bar** - Always-visible status indicator
  - Mode indicator (ON/OFF/SMART)
  - Connection status (Connected/Disconnected)
  - Click count

- **Setup Wizard** - First-time configuration
  - CDP port configuration
  - Mode selection
  - Safety preferences

- **VS Code Commands**
  - `nova.toggle` - Toggle auto-accept on/off
  - `nova.cycleMode` - Cycle through modes
  - `nova.openDashboard` - Open dashboard
  - `nova.pause` - Pause auto-accept
  - `nova.resume` - Resume auto-accept
  - `nova.addBannedCommand` - Add command to ban list
  - `nova.removeBannedCommand` - Remove command from ban list
  - `nova.runSetupWizard` - Run setup wizard

- **Keyboard Shortcuts**
  - `Ctrl+Alt+Shift+N` / `Cmd+Alt+Shift+N` - Cycle mode

#### Configuration System
- **Hot-Reload Support** - Real-time config changes without restart
- **Default Banned Commands** - Pre-configured list of dangerous commands
- **Regex Pattern Support** - Custom banned command patterns
- **Comprehensive Settings** - 20+ configurable options

### Security Features
- Production environment blocking
- Critical command detection and blocking
- High-risk command confirmation
- Banned command list with regex support
- Loop detection to prevent runaway automation
- Quota protection to prevent API limit exhaustion

### Performance Features
- Configurable polling intervals
- MutationObserver for efficient DOM changes
- Cooldown system to prevent spam clicking
- Global throttling for CDP operations
- Efficient TreeWalker-based button scanning

---

## [0.0.0] - 2026-01-01

### Added
- Initial development version
- Proof of concept implementation
