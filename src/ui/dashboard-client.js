/**
 * Nova Dashboard Client
 *
 * Client-side logic for the dashboard WebView.
 * Handles communication with the VS Code extension via postMessage.
 */

// Acquire VS Code API
const vscode = acquireVsCodeApi();

// State
let currentState = null;
let viewState = {
  isPaused: false,
  isEnabled: false,
  mode: 'OFF'
};

const MAX_ACTIVITY_ENTRIES = 50;
const POLL_INTERVAL = 2000; // 2 seconds

// DOM Elements
const elements = {
  // Connection
  connectionDot: null,
  connectionText: null,
  port: null,
  targets: null,

  // Stats
  clicksSaved: null,
  timeSaved: null,
  activeTargets: null,
  blocked: null,

  // Loop alert
  loopAlert: null,
  loopMessage: null,

  // Quota
  quotaText: null,
  quotaPercentage: null,
  quotaProgress: null,

  // Controls
  toggleBtn: null,
  pauseBtn: null,

  // Activity
  activityFeed: null,
  activityCount: null,

  // Safety
  safetyPassed: null,
  safetyFailed: null,
  injectionsBlocked: null,

  // Mode
  modeValue: null
};

// Initialize on DOM ready
document.addEventListener('DOMContentLoaded', initialize);

function initialize() {
  // Cache DOM elements
  cacheElements();

  // Set up event listeners
  setupEventListeners();

  // Request initial state
  requestState();

  // Start polling for updates
  startPolling();
}

function cacheElements() {
  elements.connectionDot = document.getElementById('connection-dot');
  elements.connectionText = document.getElementById('connection-text');
  elements.port = document.getElementById('port');
  elements.targets = document.getElementById('targets');

  elements.clicksSaved = document.getElementById('clicks-saved');
  elements.timeSaved = document.getElementById('time-saved');
  elements.activeTargets = document.getElementById('active-targets');
  elements.blocked = document.getElementById('blocked');

  elements.loopAlert = document.getElementById('loop-alert');
  elements.loopMessage = document.getElementById('loop-message');

  elements.quotaText = document.getElementById('quota-text');
  elements.quotaPercentage = document.getElementById('quota-percentage');
  elements.quotaProgress = document.querySelector('.quota-progress');

  elements.toggleBtn = document.getElementById('toggle-btn');
  elements.pauseBtn = document.getElementById('pause-btn');

  elements.activityFeed = document.getElementById('activity-feed');
  elements.activityCount = document.getElementById('activity-count');

  elements.safetyPassed = document.getElementById('safety-passed');
  elements.safetyFailed = document.getElementById('safety-failed');
  elements.injectionsBlocked = document.getElementById('injections-blocked');

  elements.modeValue = document.getElementById('mode-value');
}

function setupEventListeners() {
  // Toggle button
  if (elements.toggleBtn) {
    elements.toggleBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'toggle' });
    });
  }

  // Pause button
  if (elements.pauseBtn) {
    elements.pauseBtn.addEventListener('click', () => {
      if (viewState.isPaused) {
        vscode.postMessage({ type: 'resume' });
      } else {
        vscode.postMessage({ type: 'pause' });
      }
    });
  }

  // Dismiss loop alert
  const dismissBtn = document.getElementById('dismiss-loop');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      if (elements.loopAlert) {
        elements.loopAlert.classList.add('hidden');
      }
    });
  }

  // Listen for messages from extension
  window.addEventListener('message', handleMessage);
}

function requestState() {
  vscode.postMessage({ type: 'requestState' });
}

function startPolling() {
  setInterval(() => {
    requestState();
  }, POLL_INTERVAL);
}

function handleMessage(event) {
  const message = event.data;

  if (!message || !message.type) {
    return;
  }

  switch (message.type) {
    case 'state':
      currentState = message.state;
      viewState = message.viewState || viewState;
      render();
      break;

    case 'viewState':
      viewState = message.viewState;
      renderViewState();
      break;

    default:
      console.log('[Nova Dashboard] Unknown message:', message.type);
  }
}

function render() {
  if (!currentState) {
    renderDisconnected();
    return;
  }

  renderConnection(currentState);
  renderStats(currentState);
  renderLoopAlert(currentState);
  renderQuota(currentState);
  renderActivity(currentState.activityLog || []);
  renderSafety(currentState);
}

function renderViewState() {
  // Update control buttons
  if (elements.toggleBtn) {
    const btnText = elements.toggleBtn.querySelector('.btn-text');
    const btnIcon = elements.toggleBtn.querySelector('.btn-icon');

    if (viewState.isEnabled) {
      elements.toggleBtn.classList.add('active');
      if (btnText) btnText.textContent = 'Disable';
      if (btnIcon) btnIcon.textContent = '⏹️';
    } else {
      elements.toggleBtn.classList.remove('active');
      if (btnText) btnText.textContent = 'Enable';
      if (btnIcon) btnIcon.textContent = '▶️';
    }

    elements.toggleBtn.disabled = false;
  }

  if (elements.pauseBtn) {
    const btnText = elements.pauseBtn.querySelector('.btn-text');
    const btnIcon = elements.pauseBtn.querySelector('.btn-icon');

    if (viewState.isPaused) {
      if (btnText) btnText.textContent = 'Resume';
      if (btnIcon) btnIcon.textContent = '▶️';
    } else {
      if (btnText) btnText.textContent = 'Pause';
      if (btnIcon) btnIcon.textContent = '⏸️';
    }

    elements.pauseBtn.disabled = !viewState.isEnabled;
  }

  // Update mode indicator
  if (elements.modeValue) {
    elements.modeValue.textContent = viewState.mode;
    elements.modeValue.className = 'mode-value ' + viewState.mode;
  }
}

function renderDisconnected() {
  // Connection
  if (elements.connectionDot) {
    elements.connectionDot.className = 'connection-dot disconnected';
  }
  if (elements.connectionText) {
    elements.connectionText.textContent = 'Disconnected';
  }
  if (elements.port) {
    elements.port.textContent = 'Port: --';
  }
  if (elements.targets) {
    elements.targets.textContent = 'Targets: --';
  }
}

function renderConnection(state) {
  // Connection dot and text
  if (elements.connectionDot) {
    elements.connectionDot.className = 'connection-dot ' + state.connectionState;
  }

  const connectionTexts = {
    connected: 'Connected',
    disconnected: 'Disconnected',
    loop_paused: 'Loop Detected',
    quota_paused: 'Quota Limit'
  };

  if (elements.connectionText) {
    elements.connectionText.textContent = connectionTexts[state.connectionState] || 'Unknown';
  }

  // Port and targets
  if (elements.port) {
    elements.port.textContent = `Port: ${state.port}`;
  }
  if (elements.targets) {
    elements.targets.textContent = `Targets: ${state.targetCount}`;
  }
}

function renderStats(state) {
  // Clicks saved
  if (elements.clicksSaved) {
    elements.clicksSaved.textContent = formatNumber(state.clicksSaved);
  }

  // Time saved
  if (elements.timeSaved) {
    elements.timeSaved.textContent = formatTime(state.timeSaved);
  }

  // Active targets
  if (elements.activeTargets) {
    elements.activeTargets.textContent = state.activeTargets;
  }

  // Blocked
  if (elements.blocked) {
    elements.blocked.textContent = formatNumber(state.blockedCount);
  }
}

function renderLoopAlert(state) {
  if (!elements.loopAlert) return;

  if (state.loopDetected) {
    elements.loopAlert.classList.remove('hidden');
    if (elements.loopMessage) {
      elements.loopMessage.textContent = state.loopMessage || 'Loop detected! Auto-paused.';
    }
  } else {
    elements.loopAlert.classList.add('hidden');
  }
}

function renderQuota(state) {
  const used = state.quotaUsed || 0;
  const limit = state.quotaLimit || 1000;
  const percentage = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;

  if (elements.quotaText) {
    elements.quotaText.textContent = `${formatNumber(used)} / ${formatNumber(limit)}`;
  }

  if (elements.quotaPercentage) {
    elements.quotaPercentage.textContent = `${Math.round(percentage)}%`;
  }

  if (elements.quotaProgress) {
    // circumference = 2 * PI * r = 2 * 3.14159 * 40 = 251.327
    const circumference = 251.2;
    const offset = circumference - (percentage / 100) * circumference;
    elements.quotaProgress.style.strokeDashoffset = offset;
  }
}

function renderActivity(activityLog) {
  if (!elements.activityFeed) return;

  // Clear existing entries
  elements.activityFeed.innerHTML = '';

  if (!activityLog || activityLog.length === 0) {
    elements.activityFeed.innerHTML = '<div class="activity-empty">No activity yet</div>';
    if (elements.activityCount) {
      elements.activityCount.textContent = '0';
    }
    return;
  }

  // Limit to max entries
  const entries = activityLog.slice(-MAX_ACTIVITY_ENTRIES);

  // Add entries
  entries.forEach(entry => {
    const entryEl = createActivityEntry(entry);
    elements.activityFeed.appendChild(entryEl);
  });

  // Update count
  if (elements.activityCount) {
    elements.activityCount.textContent = activityLog.length.toString();
  }

  // Scroll to bottom
  elements.activityFeed.scrollTop = elements.activityFeed.scrollHeight;
}

function createActivityEntry(entry) {
  const div = document.createElement('div');
  div.className = `activity-entry ${entry.type}`;

  const icons = {
    click: '🖱️',
    block: '🛡️',
    loop: '🔄',
    quota: '💰',
    injection: '💉',
    error: '❌',
    info: 'ℹ️'
  };

  div.innerHTML = `
    <span class="activity-icon">${icons[entry.type] || 'ℹ️'}</span>
    <div class="activity-content">
      <div class="activity-message">${escapeHtml(entry.message)}</div>
      ${entry.target ? `<div class="activity-target">${escapeHtml(entry.target)}</div>` : ''}
    </div>
    <span class="activity-time">${formatTimestamp(entry.timestamp)}</span>
  `;

  return div;
}

function renderSafety(state) {
  if (elements.safetyPassed) {
    elements.safetyPassed.textContent = formatNumber(state.safetyChecksPassed);
    elements.safetyPassed.className = 'safety-value passed';
  }

  if (elements.safetyFailed) {
    elements.safetyFailed.textContent = formatNumber(state.safetyChecksFailed);
    elements.safetyFailed.className = 'safety-value failed';
  }

  if (elements.injectionsBlocked) {
    elements.injectionsBlocked.textContent = formatNumber(state.injectionsBlocked);
    elements.injectionsBlocked.className = 'safety-value blocked';
  }
}

// Utility functions
function formatNumber(num) {
  if (num === undefined || num === null) return '0';
  if (num >= 1000000) {
    return (num / 1000000).toFixed(1) + 'M';
  }
  if (num >= 1000) {
    return (num / 1000).toFixed(1) + 'K';
  }
  return num.toString();
}

function formatTime(seconds) {
  if (seconds === undefined || seconds === null) return '0s';

  if (seconds < 60) {
    return `${seconds}s`;
  }

  if (seconds < 3600) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }

  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

function formatTimestamp(timestamp) {
  if (!timestamp) return '';

  const date = new Date(timestamp);
  const now = new Date();
  const diff = now - date;

  // Less than a minute
  if (diff < 60000) {
    return 'now';
  }

  // Less than an hour
  if (diff < 3600000) {
    const mins = Math.floor(diff / 60000);
    return `${mins}m ago`;
  }

  // Less than a day
  if (diff < 86400000) {
    const hours = Math.floor(diff / 3600000);
    return `${hours}h ago`;
  }

  // Show date
  return date.toLocaleDateString();
}

function escapeHtml(text) {
  if (!text) return '';

  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Prevent default context menu
document.addEventListener('contextmenu', event => {
  event.preventDefault();
});
