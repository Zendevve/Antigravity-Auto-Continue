export const NOVA_INJECT_SCRIPT = `(function() {
  'use strict';

  if (window.__NOVA_INJECTED__) {
    console.log('[NOVA] Already injected, skipping');
    return;
  }
  window.__NOVA_INJECTED__ = true;

  // Use dynamic config
  let __NOVA_CONFIG__ = __CONFIG_PLACEHOLDER__;

  // Give a hook to update config without refreshing
  window.__NOVA_UPDATE_CONFIG__ = function(newConfig) {
    __NOVA_CONFIG__ = newConfig;
    console.log('[NOVA] Config updated', newConfig);
  };

  let scopedRoot = null;
  let clickCount = 0;
  let lastClickTime = 0;
  let isRunning = false;
  let pollInterval = null;
  let mutationObserver = null;
  let heartbeatInterval = null;
  const RECENT_COMMANDS = [];

  const SCOPE_SELECTORS = [
    '[data-agent-panel]',
    '.agent-panel',
    '[class*="agentPanel"]',
    '.chat-widget-container',
    '#agent-workspace'
  ];

  function logEvent(type, data) {
    console.log('[NOVA] EVENT:' + type + ' ' + data);
  }

  function logHeartbeat() {
    console.log('[NOVA] HEARTBEAT:' + clickCount + ':' + Date.now());
  }

  function findScopedRoot() {
    for (let i = 0; i < SCOPE_SELECTORS.length; i++) {
        const root = document.querySelector(SCOPE_SELECTORS[i]);
        if (root) return root;
    }
    return document.body;
  }

  function getElementText(element) {
    return (element.textContent || element.value || element.getAttribute('aria-label') || '').trim();
  }

  function extractCommandFromElement(button) {
    // Try to find an associated command text by looking for pre/code or known classes
    let current = button;
    let levels = 0;
    while (current && levels < 5) {
      if (current.tagName === 'CODE' || current.tagName === 'PRE') return current.textContent.trim();

      const className = current.getAttribute('class') || '';
      if (className.includes('terminal') || className.includes('command')) {
        return current.textContent.trim();
      }

      const attr = current.getAttribute('data-command') || current.getAttribute('data-code');
      if (attr) return attr.trim();

      current = current.parentElement;
      levels++;
    }
    return '';
  }

  function shouldBlockCommand(command) {
    if (!command) return { blocked: false };
    const lowerCommand = command.toLowerCase();

    // Check banned literal list
    if (__NOVA_CONFIG__.bannedCommands && __NOVA_CONFIG__.bannedCommands.includes(command)) {
      return { blocked: true, reason: 'banned literal' };
    }

    // Check regex list
    if (__NOVA_CONFIG__.bannedCommandsRegex) {
        for (let i = 0; i < __NOVA_CONFIG__.bannedCommandsRegex.length; i++) {
            try {
                const regex = new RegExp(__NOVA_CONFIG__.bannedCommandsRegex[i], 'i');
                if (regex.test(command)) return { blocked: true, reason: 'regex matched' };
            } catch(e) {}
        }
    }

    // Check loop detection
    if (__NOVA_CONFIG__.loopDetection) {
        RECENT_COMMANDS.push({ cmd: command, time: Date.now() });
        const windowMs = __NOVA_CONFIG__.loopWindowSeconds * 1000;
        const now = Date.now();
        while (RECENT_COMMANDS.length > 0 && (now - RECENT_COMMANDS[0].time > windowMs)) {
            RECENT_COMMANDS.shift();
        }
        const similarCount = RECENT_COMMANDS.filter(c => c.cmd === command).length;
        if (similarCount >= __NOVA_CONFIG__.loopThreshold) {
            return { blocked: true, reason: 'loop detected: ' + similarCount + ' repeats' };
        }
    }

    return { blocked: false };
  }

  function handleButtonClick(button) {
    const command = extractCommandFromElement(button);
    const btnText = getElementText(button);

    // Safety check first!
    const blockCheck = shouldBlockCommand(command);
    if (blockCheck.blocked) {
       logEvent('BLOCKED', 'critical:' + command + ' reason:' + blockCheck.reason);
       return;
    }

    // Cooldown/throttle check
    const now = Date.now();
    if (now - lastClickTime < (__NOVA_CONFIG__.globalThrottleMs || 100)) return;
    const lastClicked = button.getAttribute('data-nova-last-click');
    if (lastClicked && (now - parseInt(lastClicked, 10)) < (__NOVA_CONFIG__.clickCooldownMs || 5000)) return;

    // Log proper contract for extension core
    logEvent('CLICKED', JSON.stringify({ command: command, button: btnText }));

    setTimeout(function() {
        button.setAttribute('data-nova-last-click', Date.now().toString());
        button.click();
        clickCount++;
        lastClickTime = Date.now();
        console.log('[NOVA] Auto-accepted confirmation #' + clickCount);
    }, __NOVA_CONFIG__.mutationDelayMs || 50);
  }

  function isAcceptButton(element) {
    if (element.disabled) return false;
    if (element.getAttribute('aria-disabled') === 'true') return false;

    // Use robust DOM accessibility hints
    const tagName = element.tagName;
    const isButton = tagName === 'BUTTON' || element.getAttribute('role') === 'button' || (tagName === 'INPUT' && ['submit', 'button'].includes(element.type));
    if (!isButton) return false;

    // Reject patterns takes precedence
    const text = getElementText(element).toLowerCase();
    const rejects = ['reject', 'deny', 'cancel', 'stop', 'abort', 'dismiss'];
    for(let r of rejects) {
      if (text.includes(r)) return false;
    }

    // Accept patterns
    const accepts = ['accept', 'confirm', 'allow', 'proceed', 'run', 'execute', 'yes'];
    for(let a of accepts) {
        if (text.includes(a)) return true;
    }

    return false;
  }

  function scanAndClick() {
     if (!scopedRoot) return;
     const candidates = scopedRoot.querySelectorAll('button, input, [role="button"]');
     for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        if (isAcceptButton(el)) {
            // Also check offset visibility
            if (el.offsetParent === null) continue;
            handleButtonClick(el);
            break; // only handle one per cycle
        }
     }
  }

  function start() {
    if (isRunning) return;
    scopedRoot = findScopedRoot();
    if (!scopedRoot) {
       console.warn('[NOVA] Scoped root not found, utilizing body');
       scopedRoot = document.body;
    }

    // Periodic fallback
    pollInterval = setInterval(scanAndClick, __NOVA_CONFIG__.pollIntervalMs || 1000);

    // Dynamic reaction
    mutationObserver = new MutationObserver((muts) => {
        let added = false;
        for (let m of muts) {
            if (m.addedNodes.length > 0) added = true;
        }
        if (added) scanAndClick();
    });
    mutationObserver.observe(scopedRoot, { childList: true, subtree: true });

    // Heartbeat
    window.__NOVA_ALIVE = 'NOVA_ACTIVE';
    heartbeatInterval = setInterval(logHeartbeat, 5000);

    logEvent('ENGINE_STARTED', 'ready');
    isRunning = true;
  }

  function stop() {
    if (pollInterval) clearInterval(pollInterval);
    if (heartbeatInterval) clearInterval(heartbeatInterval);
    if (mutationObserver) mutationObserver.disconnect();
    isRunning = false;
    logEvent('ENGINE_STOPPED', 'stop sequence');
  }

  window.__NOVA_CLEANUP = stop;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    setTimeout(start, 50);
  }

})();`;
