/**
 * Nova Injection Script
 *
 * DOM script that runs inside Antigravity's renderer.
 * Handles button detection, auto-clicking, and event reporting.
 *
 * Features:
 * - Scope lock for agent panel detection
 * - Button scanner with TreeWalker
 * - MutationObserver for dynamic content
 * - Fallback polling for shadow DOM
 * - Per-element and global cooldown
 * - Heartbeat monitoring
 * - Event bridge logging
 * - Shadow DOM piercing
 * - Auto-expand collapsed sections
 */

(function () {
  'use strict';

  // ============================================
  // CONSTANTS
  // ============================================

  // Timing constants (ms)
  const THROTTLE_DELAY_MS = 100;
  const MUTATION_DELAY_MS = 80;
  const POLL_INTERVAL_MS = 1500;
  const ELEMENT_COOLDOWN_MS = 5000;
  const GLOBAL_THROTTLE_MS = 150;
  const HEARTBEAT_INTERVAL_MS = 5000;

  // Scope lock selectors (priority order)
  const SCOPE_SELECTORS = [
    '[data-agent-panel]',
    '.agent-panel',
    '[class*="agentPanel"]',
    '.chat-widget-container'
  ];

  // Panel/agent/chat class patterns for fallback
  const PANEL_CLASS_PATTERNS = [
    /panel/i,
    /agent/i,
    /chat/i,
    /widget/i,
    /modal/i,
    /dialog/i
  ];

  // Expand button text patterns
  const EXPAND_PATTERNS = [
    /show\s*more/i,
    /expand/i,
    /details/i,
    /show\s*all/i,
    /load\s*more/i,
    /see\s*more/i
  ];

  // Accept button patterns
  const ACCEPT_PATTERNS = [
    { text: 'accept all', matchType: 'contains', priority: 10 },
    { text: 'accept', matchType: 'startsWith', priority: 9 },
    { text: 'run command', matchType: 'contains', priority: 8 },
    { text: 'run', matchType: 'startsWith', priority: 7 },
    { text: 'allow', matchType: 'startsWith', priority: 6 },
    { text: 'proceed', matchType: 'startsWith', priority: 6 },
    { text: 'continue', matchType: 'startsWith', priority: 5 },
    { text: 'approve', matchType: 'startsWith', priority: 5 },
    { text: 'retry', matchType: 'startsWith', priority: 3 },
    { text: 'yes', matchType: 'exact', priority: 2 }
  ];

  // Reject button patterns
  const REJECT_PATTERNS = [
    'reject', 'deny', 'cancel', 'stop', 'abort', 'dismiss'
  ];

  // Critical commands that should never be auto-accepted
  const CRITICAL_COMMANDS = [
    'rm -rf /', 'rm -rf ~', 'rm -rf /tmp', 'rm -rf /var',
    'format c:', 'mkfs', 'dd if=', ':(){ :|:& };:', 'chmod -R 777 /'
  ];

  // ============================================
  // STATE
  // ============================================

  let scopedRoot: Element | null = null;
  let clickCount = 0;
  let lastClickTime = 0;
  let loopDetectionCount = 0;
  let lastLoopCheck = 0;
  let heartbeatInterval: number | null = null;
  let mutationObserver: MutationObserver | null = null;
  let pollInterval: number | null = null;
  let isRunning = false;

  // ============================================
  // EVENT BRIDGE
  // ============================================

  function logEvent(type: string, data: string): void {
    console.log(`[NOVA] EVENT:${type}:${data}`);
  }

  function logHeartbeat(): void {
    const timestamp = Date.now();
    console.log(`[NOVA] HEARTBEAT:${clickCount}:${timestamp}`);
  }

  // ============================================
  // SCOPE LOCK
  // ============================================

  function findScopedRoot(): Element {
    // Try each selector in priority order
    for (const selector of SCOPE_SELECTORS) {
      const element = document.querySelector(selector);
      if (element) {
        logEvent('SCOPE_LOCKED', `selector:${selector}`);
        return element;
      }
    }

    // Fallback: find ancestor of accept button matching panel/agent/chat pattern
    const acceptButton = findAnyAcceptButton();
    if (acceptButton) {
      const ancestor = findPanelAncestor(acceptButton);
      if (ancestor) {
        logEvent('SCOPE_LOCKED', 'fallback:ancestor');
        return ancestor;
      }
    }

    // Last resort: document.body with warning
    logEvent('SCOPE_WARNING', 'falling back to document.body');
    console.warn('[NOVA] WARNING: Could not find scoped root, using document.body');
    return document.body;
  }

  function findAnyAcceptButton(): Element | null {
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT,
      {
        acceptNode: (node: Node): number => {
          const element = node as Element;
          const tagName = element.tagName.toLowerCase();
          if (tagName === 'button' || tagName === 'a') {
            return NodeFilter.FILTER_ACCEPT;
          }
          if (tagName === 'input') {
            const input = element as HTMLInputElement;
            const type = input.type?.toLowerCase();
            if (type === 'submit' || type === 'button' || type === 'image') {
              return NodeFilter.FILTER_ACCEPT;
            }
          }
          return NodeFilter.FILTER_SKIP;
        }
      }
    );

    let currentNode: Node | null = walker.currentNode;
    while (currentNode) {
      const element = currentNode as Element;
      const text = getElementText(element).toLowerCase();
      for (const pattern of ACCEPT_PATTERNS) {
        if (matchesPattern(text, pattern)) {
          return element;
        }
      }
      currentNode = walker.nextNode();
    }

    return null;
  }

  function findPanelAncestor(element: Element): Element | null {
    let current: Element | null = element.parentElement;
    const maxLevels = 10;
    let level = 0;

    while (current && level < maxLevels) {
      const className = current.getAttribute('class') || '';
      const id = current.getAttribute('id') || '';

      for (const pattern of PANEL_CLASS_PATTERNS) {
        if (pattern.test(className) || pattern.test(id)) {
          return current;
        }
      }

      current = current.parentElement;
      level++;
    }

    return null;
  }

  // ============================================
  // PATTERN MATCHING
  // ============================================

  function matchesPattern(text: string, pattern: { text: string; matchType: string }): boolean {
    if (!text || !pattern) return false;

    const lowerText = text.toLowerCase();
    const lowerPattern = pattern.text.toLowerCase();

    switch (pattern.matchType) {
      case 'exact':
        return lowerText === lowerPattern;
      case 'startsWith':
        return lowerText.startsWith(lowerPattern);
      case 'contains':
        return lowerText.includes(lowerPattern);
      default:
        return false;
    }
  }

  function matchesWithWordBoundary(text: string, pattern: string): boolean {
    if (!text || !pattern) return false;

    const lowerText = text.toLowerCase();
    const escapedPattern = pattern.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escapedPattern}\\b`, 'i');

    return regex.test(lowerText);
  }

  function matchesRejectPattern(text: string): boolean {
    if (!text) return false;

    const lowerText = text.toLowerCase();
    return REJECT_PATTERNS.some(rejectPattern =>
      matchesWithWordBoundary(lowerText, rejectPattern)
    );
  }

  // ============================================
  // ELEMENT UTILITIES
  // ============================================

  function getElementText(element: Element): string {
    const htmlElement = element as HTMLElement;

    let text = htmlElement.textContent || '';
    if (!text) {
      const value = htmlElement.getAttribute('value');
      if (value) text = value;
    }
    if (!text) {
      const ariaLabel = htmlElement.getAttribute('aria-label');
      if (ariaLabel) text = ariaLabel;
    }

    return text.trim();
  }

  function isElementVisible(element: Element): boolean {
    const htmlElement = element as HTMLElement;

    if (!htmlElement) return false;

    // Check offsetParent for visibility (common technique)
    if (htmlElement.offsetParent === null) return false;

    const style = window.getComputedStyle(htmlElement);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }

    const rect = htmlElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return false;
    }

    return true;
  }

  function isElementEnabled(element: Element): boolean {
    const htmlElement = element as HTMLButtonElement | HTMLInputElement;

    if (!htmlElement) return true;

    if (htmlElement.disabled) return false;

    const ariaDisabled = htmlElement.getAttribute('aria-disabled');
    if (ariaDisabled && ariaDisabled.toLowerCase() === 'true') {
      return false;
    }

    return true;
  }

  function isInCooldown(element: Element): boolean {
    const htmlElement = element as HTMLElement;
    const now = Date.now();

    const lastClicked = htmlElement.getAttribute('data-nova-clicked');
    if (lastClicked) {
      const clickedTime = parseInt(lastClicked, 10);
      if (!isNaN(clickedTime) && (now - clickedTime) < ELEMENT_COOLDOWN_MS) {
        return true;
      }
    }

    return false;
  }

  function setCooldown(element: Element): void {
    const htmlElement = element as HTMLElement;
    htmlElement.setAttribute('data-nova-clicked', Date.now().toString());
  }

  // ============================================
  // BUTTON SCANNER
  // ============================================

  function findAcceptButtons(root: Element): Element[] {
    if (!root || !scopedRoot) return [];

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT,
      {
        acceptNode: (node: Node): number => {
          const element = node as Element;
          const tagName = element.tagName.toLowerCase();

          if (tagName === 'button' || tagName === 'a') {
            return NodeFilter.FILTER_ACCEPT;
          }

          if (tagName === 'input') {
            const input = element as HTMLInputElement;
            const type = input.type?.toLowerCase();
            if (type === 'submit' || type === 'button' || type === 'image') {
              return NodeFilter.FILTER_ACCEPT;
            }
          }

          const role = element.getAttribute('role');
          if (role === 'button' || role === 'menuitem') {
            return NodeFilter.FILTER_ACCEPT;
          }

          return NodeFilter.FILTER_SKIP;
        }
      }
    );

    const buttons: Element[] = [];
    let currentNode: Node | null = walker.currentNode;

    while (currentNode) {
      const element = currentNode as Element;

      // Check visibility, enabled state, and cooldown
      if (isElementVisible(element) && isElementEnabled(element) && !isInCooldown(element)) {
        const text = getElementText(element);

        if (text && !matchesRejectPattern(text)) {
          // Find matching pattern by priority
          for (const pattern of ACCEPT_PATTERNS) {
            if (matchesPattern(text, pattern)) {
              buttons.push(element);
              break;
            }
          }
        }
      }

      // Also scan shadow DOM
      if (element.shadowRoot) {
        const shadowButtons = findAcceptButtons(element.shadowRoot as unknown as Element);
        buttons.push(...shadowButtons);
      }

      currentNode = walker.nextNode();
    }

    return buttons;
  }

  function findBestAcceptButton(): Element | null {
    if (!scopedRoot) return null;

    const buttons = findAcceptButtons(scopedRoot);

    if (buttons.length === 0) return null;

    // Return the first (highest priority) button
    return buttons[0];
  }

  // ============================================
  // SHADOW DOM PIERCING
  // ============================================

  function scanShadowDOM(root: Element): Element[] {
    const results: Element[] = [];
    const elementsWithShadow = root.querySelectorAll('*');

    elementsWithShadow.forEach((element) => {
      if (element.shadowRoot) {
        const shadowButtons = findAcceptButtons(element.shadowRoot as unknown as Element);
        results.push(...shadowButtons);

        // Recursively scan nested shadow DOMs
        results.push(...scanShadowDOM(element.shadowRoot as unknown as Element));
      }
    });

    return results;
  }

  // ============================================
  // AUTO-EXPAND COLLAPSED SECTIONS
  // ============================================

  function expandCollapsedSections(): void {
    if (!scopedRoot) return;

    // Find elements with aria-expanded="false"
    const collapsedElements = scopedRoot.querySelectorAll('[aria-expanded="false"]');
    collapsedElements.forEach((element) => {
      const tagName = element.tagName.toLowerCase();
      if (tagName === 'button' || tagName === 'a' || tagName === 'div') {
        if (isElementVisible(element) && isElementEnabled(element)) {
          const text = getElementText(element);
          if (text) {
            logEvent('AUTO_EXPAND', `aria-expanded:${text.substring(0, 20)}`);
            clickElement(element);
          }
        }
      }
    });

    // Find elements with expand patterns in text
    const allElements = scopedRoot.querySelectorAll('button, a, div, span');
    allElements.forEach((element) => {
      if (isElementVisible(element) && isElementEnabled(element)) {
        const text = getElementText(element);
        for (const pattern of EXPAND_PATTERNS) {
          if (pattern.test(text)) {
            logEvent('AUTO_EXPAND', `pattern:${text.substring(0, 20)}`);
            clickElement(element);
            break;
          }
        }
      }
    });
  }

  // ============================================
  // CLICK HANDLING
  // ============================================

  function clickElement(element: Element): void {
    const htmlElement = element as HTMLElement;

    // Mark as clicked for cooldown
    setCooldown(element);

    // Perform click
    htmlElement.click();

    // Update counters
    clickCount++;
    lastClickTime = Date.now();

    logEvent('CLICKED', getElementText(element).substring(0, 30));
  }

  function shouldThrottle(): boolean {
    const now = Date.now();
    if (now - lastClickTime < GLOBAL_THROTTLE_MS) {
      return true;
    }
    return false;
  }

  // ============================================
  // LOOP DETECTION
  // ============================================

  function checkLoopDetection(): void {
    const now = Date.now();

    // Reset counter every 60 seconds
    if (now - lastLoopCheck > 60000) {
      loopDetectionCount = 0;
      lastLoopCheck = now;
    }

    // If we've clicked more than 4 times in a short period
    const recentClicks = clickCount;
    if (recentClicks > loopDetectionCount + 4) {
      loopDetectionCount = recentClicks;
      logEvent('LOOP_DETECTED', `clicks:${recentClicks}`);
    }
  }

  // ============================================
  // SAFETY CHECK
  // ============================================

  function extractCommandFromElement(button: Element): string {
    // Walk up DOM to find command-related elements
    let current: Element | null = button;
    const maxLevels = 5;
    let level = 0;

    while (current && level < maxLevels) {
      const tagName = current.tagName.toLowerCase();
      if (tagName === 'code' || tagName === 'pre') {
        return current.textContent?.trim() || '';
      }

      const className = current.getAttribute('class') || '';
      if (className.includes('terminal') || className.includes('command') || className.includes('console')) {
        return current.textContent?.trim() || '';
      }

      const dataCommand = current.getAttribute('data-command');
      if (dataCommand) return dataCommand.trim();

      const dataCode = current.getAttribute('data-code');
      if (dataCode) return dataCode.trim();

      current = current.parentElement;
      level++;
    }

    return '';
  }

  function isCriticalCommand(commandText: string): boolean {
    if (!commandText) return false;

    const lowerCommand = commandText.toLowerCase();
    return CRITICAL_COMMANDS.some(critical => lowerCommand.includes(critical.toLowerCase()));
  }

  // ============================================
  // MAIN SCAN AND CLICK
  // ============================================

  function scanAndClick(): void {
    // Check global throttle
    if (shouldThrottle()) {
      return;
    }

    // Expand collapsed sections first
    expandCollapsedSections();

    // Find best accept button
    const button = findBestAcceptButton();

    if (!button) {
      // Try shadow DOM as fallback
      const shadowButtons = scanShadowDOM(scopedRoot!);
      if (shadowButtons.length > 0) {
        const shadowButton = shadowButtons[0];
        handleButtonClick(shadowButton);
      }
      return;
    }

    handleButtonClick(button);
  }

  function handleButtonClick(button: Element): void {
    // Extract command for safety check
    const command = extractCommandFromElement(button);

    // Check for critical commands
    if (command && isCriticalCommand(command)) {
      logEvent('BLOCKED', `critical:${command.substring(0, 30)}`);
      return;
    }

    // Delay click to let React finish rendering
    setTimeout(() => {
      clickElement(button);
    }, MUTATION_DELAY_MS);
  }

  // ============================================
  // MUTATION OBSERVER
  // ============================================

  function setupMutationObserver(): void {
    if (!scopedRoot) return;

    let throttleTimeout: number | null = null;

    mutationObserver = new MutationObserver((mutations) => {
      // Check if any mutations added nodes
      const hasAddedNodes = mutations.some(mutation => mutation.addedNodes.length > 0);

      if (!hasAddedNodes) return;

      // Throttle to prevent CPU spikes
      if (throttleTimeout) return;

      throttleTimeout = window.setTimeout(() => {
        throttleTimeout = null;
        scanAndClick();
      }, THROTTLE_DELAY_MS);
    });

    mutationObserver.observe(scopedRoot, {
      childList: true,
      subtree: true
    });

    logEvent('ENGINE_STARTED', 'mutation_observer');
  }

  // ============================================
  // FALLBACK POLL
  // ============================================

  function setupFallbackPoll(): void {
    pollInterval = window.setInterval(() => {
      scanAndClick();
    }, POLL_INTERVAL_MS);

    logEvent('ENGINE_STARTED', 'fallback_poll');
  }

  // ============================================
  // HEARTBEAT
  // ============================================

  function setupHeartbeat(): void {
    // Set global flag
    (window as any).__NOVA_ALIVE = 'NOVA_ACTIVE';

    heartbeatInterval = window.setInterval(() => {
      logHeartbeat();
      // Also check for loop detection
      checkLoopDetection();
    }, HEARTBEAT_INTERVAL_MS);

    logHeartbeat();
  }

  // ============================================
  // CLEANUP
  // ============================================

  function cleanup(): void {
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }

    if (pollInterval) {
      clearInterval(pollInterval);
      pollInterval = null;
    }

    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }

    isRunning = false;
    logEvent('ENGINE_STOPPED', 'cleanup called');
  }

  // Expose cleanup for external control
  (window as any).__NOVA_CLEANUP = cleanup;

  // ============================================
  // INITIALIZATION
  // ============================================

  function initialize(): void {
    if (isRunning) return;

    logEvent('ENGINE_STARTED', 'initializing');

    // Find scoped root
    scopedRoot = findScopedRoot();

    if (!scopedRoot) {
      console.error('[NOVA] ERROR: Could not find scoped root');
      return;
    }

    // Setup components
    setupMutationObserver();
    setupFallbackPoll();
    setupHeartbeat();

    // Initial scan
    scanAndClick();

    isRunning = true;
    logEvent('ENGINE_STARTED', 'ready');
  }

  // Start when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize);
  } else {
    // Small delay to ensure page is fully loaded
    setTimeout(initialize, 100);
  }

})();

/**
 * Nova Injection Script - Export
 *
 * This module exports the injection script as a template string
 * for injection via Chrome DevTools Protocol or other methods.
 */

// Store the IIFE source code for export
const NOVA_INJECT_SOURCE = `(function() {
  'use strict';

  // ============================================
  // CONSTANTS
  // ============================================

  // Timing constants (ms)
  var THROTTLE_DELAY_MS = 100;
  var MUTATION_DELAY_MS = 80;
  var POLL_INTERVAL_MS = 1500;
  var ELEMENT_COOLDOWN_MS = 5000;
  var GLOBAL_THROTTLE_MS = 150;
  var HEARTBEAT_INTERVAL_MS = 5000;

  // Scope lock selectors (priority order)
  var SCOPE_SELECTORS = [
    '[data-agent-panel]',
    '.agent-panel',
    '[class*="agentPanel"]',
    '.chat-widget-container'
  ];

  // Panel/agent/chat class patterns for fallback
  var PANEL_CLASS_PATTERNS = [
    /panel/i,
    /agent/i,
    /chat/i,
    /widget/i,
    /modal/i,
    /dialog/i
  ];

  // Expand button text patterns
  var EXPAND_PATTERNS = [
    /show\\s*more/i,
    /expand/i,
    /details/i,
    /show\\s*all/i,
    /load\\s*more/i,
    /see\\s*more/i
  ];

  // Accept button patterns
  var ACCEPT_PATTERNS = [
    { text: 'accept all', matchType: 'contains', priority: 10 },
    { text: 'accept', matchType: 'startsWith', priority: 9 },
    { text: 'run command', matchType: 'contains', priority: 8 },
    { text: 'run', matchType: 'startsWith', priority: 7 },
    { text: 'allow', matchType: 'startsWith', priority: 6 },
    { text: 'proceed', matchType: 'startsWith', priority: 6 },
    { text: 'continue', matchType: 'startsWith', priority: 5 },
    { text: 'approve', matchType: 'startsWith', priority: 5 },
    { text: 'retry', matchType: 'startsWith', priority: 3 },
    { text: 'yes', matchType: 'exact', priority: 2 }
  ];

  // Reject button patterns
  var REJECT_PATTERNS = [
    'reject', 'deny', 'cancel', 'stop', 'abort', 'dismiss'
  ];

  // Critical commands that should never be auto-accepted
  var CRITICAL_COMMANDS = [
    'rm -rf /', 'rm -rf ~', 'rm -rf /tmp', 'rm -rf /var',
    'format c:', 'mkfs', 'dd if=', ':(){ :|:& };:', 'chmod -R 777 /'
  ];

  // ============================================
  // STATE
  // ============================================

  var scopedRoot = null;
  var clickCount = 0;
  var lastClickTime = 0;
  var loopDetectionCount = 0;
  var lastLoopCheck = 0;
  var heartbeatInterval = null;
  var mutationObserver = null;
  var pollInterval = null;
  var isRunning = false;

  // ============================================
  // EVENT BRIDGE
  // ============================================

  function logEvent(type, data) {
    console.log('[NOVA] EVENT:' + type + ':' + data);
  }

  function logHeartbeat() {
    var timestamp = Date.now();
    console.log('[NOVA] HEARTBEAT:' + clickCount + ':' + timestamp);
  }

  // ============================================
  // SCOPE LOCK
  // ============================================

  function findScopedRoot() {
    var selector, element, i;
    for (i = 0; i < SCOPE_SELECTORS.length; i++) {
      selector = SCOPE_SELECTORS[i];
      element = document.querySelector(selector);
      if (element) {
        logEvent('SCOPE_LOCKED', 'selector:' + selector);
        return element;
      }
    }

    var acceptButton = findAnyAcceptButton();
    if (acceptButton) {
      var ancestor = findPanelAncestor(acceptButton);
      if (ancestor) {
        logEvent('SCOPE_LOCKED', 'fallback:ancestor');
        return ancestor;
      }
    }

    logEvent('SCOPE_WARNING', 'falling back to document.body');
    console.warn('[NOVA] WARNING: Could not find scoped root, using document.body');
    return document.body;
  }

  function findAnyAcceptButton() {
    var walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT,
      {
        acceptNode: function(node) {
          var element = node;
          var tagName = element.tagName.toLowerCase();
          if (tagName === 'button' || tagName === 'a') {
            return NodeFilter.FILTER_ACCEPT;
          }
          if (tagName === 'input') {
            var input = element;
            var type = input.type ? input.type.toLowerCase() : '';
            if (type === 'submit' || type === 'button' || type === 'image') {
              return NodeFilter.FILTER_ACCEPT;
            }
          }
          return NodeFilter.FILTER_SKIP;
        }
      }
    );

    var currentNode = walker.currentNode;
    var text, pattern;
    while (currentNode) {
      var element = currentNode;
      text = getElementText(element).toLowerCase();
      for (i = 0; i < ACCEPT_PATTERNS.length; i++) {
        pattern = ACCEPT_PATTERNS[i];
        if (matchesPattern(text, pattern)) {
          return element;
        }
      }
      currentNode = walker.nextNode();
    }

    return null;
  }

  function findPanelAncestor(element) {
    var current = element.parentElement;
    var maxLevels = 10;
    var level = 0;
    var className, id, pattern;

    while (current && level < maxLevels) {
      className = current.getAttribute('class') || '';
      id = current.getAttribute('id') || '';

      for (i = 0; i < PANEL_CLASS_PATTERNS.length; i++) {
        pattern = PANEL_CLASS_PATTERNS[i];
        if (pattern.test(className) || pattern.test(id)) {
          return current;
        }
      }

      current = current.parentElement;
      level++;
    }

    return null;
  }

  // ============================================
  // PATTERN MATCHING
  // ============================================

  function matchesPattern(text, pattern) {
    if (!text || !pattern) return false;

    var lowerText = text.toLowerCase();
    var lowerPattern = pattern.text.toLowerCase();

    switch (pattern.matchType) {
      case 'exact':
        return lowerText === lowerPattern;
      case 'startsWith':
        return lowerText.indexOf(lowerPattern) === 0;
      case 'contains':
        return lowerText.indexOf(lowerPattern) !== -1;
      default:
        return false;
    }
  }

  function matchesWithWordBoundary(text, pattern) {
    if (!text || !pattern) return false;

    var lowerText = text.toLowerCase();
    var escapedPattern = pattern.toLowerCase().replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
    var regex = new RegExp('\\\\b' + escapedPattern + '\\\\b', 'i');

    return regex.test(lowerText);
  }

  function matchesRejectPattern(text) {
    if (!text) return false;

    var lowerText = text.toLowerCase();
    var i;
    for (i = 0; i < REJECT_PATTERNS.length; i++) {
      if (matchesWithWordBoundary(lowerText, REJECT_PATTERNS[i])) {
        return true;
      }
    }
    return false;
  }

  // ============================================
  // ELEMENT UTILITIES
  // ============================================

  function getElementText(element) {
    var text = element.textContent || '';
    if (!text) {
      var value = element.getAttribute('value');
      if (value) text = value;
    }
    if (!text) {
      var ariaLabel = element.getAttribute('aria-label');
      if (ariaLabel) text = ariaLabel;
    }

    return text.trim();
  }

  function isElementVisible(element) {
    if (!element) return false;

    if (element.offsetParent === null) return false;

    var style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }

    var rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return false;
    }

    return true;
  }

  function isElementEnabled(element) {
    if (!element) return true;

    if (element.disabled) return false;

    var ariaDisabled = element.getAttribute('aria-disabled');
    if (ariaDisabled && ariaDisabled.toLowerCase() === 'true') {
      return false;
    }

    return true;
  }

  function isInCooldown(element) {
    var now = Date.now();
    var lastClicked = element.getAttribute('data-nova-clicked');
    if (lastClicked) {
      var clickedTime = parseInt(lastClicked, 10);
      if (!isNaN(clickedTime) && (now - clickedTime) < ELEMENT_COOLDOWN_MS) {
        return true;
      }
    }

    return false;
  }

  function setCooldown(element) {
    element.setAttribute('data-nova-clicked', Date.now().toString());
  }

  // ============================================
  // BUTTON SCANNER
  // ============================================

  function findAcceptButtons(root) {
    if (!root || !scopedRoot) return [];

    var walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT,
      {
        acceptNode: function(node) {
          var element = node;
          var tagName = element.tagName.toLowerCase();

          if (tagName === 'button' || tagName === 'a') {
            return NodeFilter.FILTER_ACCEPT;
          }

          if (tagName === 'input') {
            var input = element;
            var type = input.type ? input.type.toLowerCase() : '';
            if (type === 'submit' || type === 'button' || type === 'image') {
              return NodeFilter.FILTER_ACCEPT;
            }
          }

          var role = element.getAttribute('role');
          if (role === 'button' || role === 'menuitem') {
            return NodeFilter.FILTER_ACCEPT;
          }

          return NodeFilter.FILTER_SKIP;
        }
      }
    );

    var buttons = [];
    var currentNode = walker.currentNode;
    var text, pattern, i;

    while (currentNode) {
      var element = currentNode;

      if (isElementVisible(element) && isElementEnabled(element) && !isInCooldown(element)) {
        text = getElementText(element);

        if (text && !matchesRejectPattern(text)) {
          for (i = 0; i < ACCEPT_PATTERNS.length; i++) {
            pattern = ACCEPT_PATTERNS[i];
            if (matchesPattern(text, pattern)) {
              buttons.push(element);
              break;
            }
          }
        }
      }

      if (element.shadowRoot) {
        var shadowButtons = findAcceptButtons(element.shadowRoot);
        buttons.push.apply(buttons, shadowButtons);
      }

      currentNode = walker.nextNode();
    }

    return buttons;
  }

  function findBestAcceptButton() {
    if (!scopedRoot) return null;

    var buttons = findAcceptButtons(scopedRoot);

    if (buttons.length === 0) return null;

    return buttons[0];
  }

  // ============================================
  // SHADOW DOM PIERCING
  // ============================================

  function scanShadowDOM(root) {
    var results = [];
    var elementsWithShadow = root.querySelectorAll('*');
    var i;

    for (i = 0; i < elementsWithShadow.length; i++) {
      var element = elementsWithShadow[i];
      if (element.shadowRoot) {
        var shadowButtons = findAcceptButtons(element.shadowRoot);
        results.push.apply(results, shadowButtons);

        results.push.apply(results, scanShadowDOM(element.shadowRoot));
      }
    }

    return results;
  }

  // ============================================
  // AUTO-EXPAND COLLAPSED SECTIONS
  // ============================================

  function expandCollapsedSections() {
    if (!scopedRoot) return;

    var collapsedElements = scopedRoot.querySelectorAll('[aria-expanded="false"]');
    var i, element, tagName, text;

    for (i = 0; i < collapsedElements.length; i++) {
      element = collapsedElements[i];
      tagName = element.tagName.toLowerCase();
      if (tagName === 'button' || tagName === 'a' || tagName === 'div') {
        if (isElementVisible(element) && isElementEnabled(element)) {
          text = getElementText(element);
          if (text) {
            logEvent('AUTO_EXPAND', 'aria-expanded:' + text.substring(0, 20));
            clickElement(element);
          }
        }
      }
    }

    var allElements = scopedRoot.querySelectorAll('button, a, div, span');
    for (i = 0; i < allElements.length; i++) {
      element = allElements[i];
      if (isElementVisible(element) && isElementEnabled(element)) {
        text = getElementText(element);
        var j, pattern;
        for (j = 0; j < EXPAND_PATTERNS.length; j++) {
          pattern = EXPAND_PATTERNS[j];
          if (pattern.test(text)) {
            logEvent('AUTO_EXPAND', 'pattern:' + text.substring(0, 20));
            clickElement(element);
            break;
          }
        }
      }
    }
  }

  // ============================================
  // CLICK HANDLING
  // ============================================

  function clickElement(element) {
    setCooldown(element);
    element.click();
    clickCount++;
    lastClickTime = Date.now();
    logEvent('CLICKED', getElementText(element).substring(0, 30));
  }

  function shouldThrottle() {
    var now = Date.now();
    if (now - lastClickTime < GLOBAL_THROTTLE_MS) {
      return true;
    }
    return false;
  }

  // ============================================
  // LOOP DETECTION
  // ============================================

  function checkLoopDetection() {
    var now = Date.now();

    if (now - lastLoopCheck > 60000) {
      loopDetectionCount = 0;
      lastLoopCheck = now;
    }

    var recentClicks = clickCount;
    if (recentClicks > loopDetectionCount + 4) {
      loopDetectionCount = recentClicks;
      logEvent('LOOP_DETECTED', 'clicks:' + recentClicks);
    }
  }

  // ============================================
  // SAFETY CHECK
  // ============================================

  function extractCommandFromElement(button) {
    var current = button;
    var maxLevels = 5;
    var level = 0;
    var tagName, className, dataCommand, dataCode;

    while (current && level < maxLevels) {
      tagName = current.tagName.toLowerCase();
      if (tagName === 'code' || tagName === 'pre') {
        return current.textContent ? current.textContent.trim() : '';
      }

      className = current.getAttribute('class') || '';
      if (className.indexOf('terminal') !== -1 || className.indexOf('command') !== -1 || className.indexOf('console') !== -1) {
        return current.textContent ? current.textContent.trim() : '';
      }

      dataCommand = current.getAttribute('data-command');
      if (dataCommand) return dataCommand.trim();

      dataCode = current.getAttribute('data-code');
      if (dataCode) return dataCode.trim();

      current = current.parentElement;
      level++;
    }

    return '';
  }

  function isCriticalCommand(commandText) {
    if (!commandText) return false;

    var lowerCommand = commandText.toLowerCase();
    var i;
    for (i = 0; i < CRITICAL_COMMANDS.length; i++) {
      if (lowerCommand.indexOf(CRITICAL_COMMANDS[i].toLowerCase()) !== -1) {
        return true;
      }
    }
    return false;
  }

  // ============================================
  // MAIN SCAN AND CLICK
  // ============================================

  function scanAndClick() {
    if (shouldThrottle()) {
      return;
    }

    expandCollapsedSections();

    var button = findBestAcceptButton();

    if (!button) {
      var shadowButtons = scanShadowDOM(scopedRoot);
      if (shadowButtons.length > 0) {
        var shadowButton = shadowButtons[0];
        handleButtonClick(shadowButton);
      }
      return;
    }

    handleButtonClick(button);
  }

  function handleButtonClick(button) {
    var command = extractCommandFromElement(button);

    if (command && isCriticalCommand(command)) {
      logEvent('BLOCKED', 'critical:' + command.substring(0, 30));
      return;
    }

    setTimeout(function() {
      clickElement(button);
    }, MUTATION_DELAY_MS);
  }

  // ============================================
  // MUTATION OBSERVER
  // ============================================

  function setupMutationObserver() {
    if (!scopedRoot) return;

    var throttleTimeout = null;

    mutationObserver = new MutationObserver(function(mutations) {
      var hasAddedNodes = false;
      var i;
      for (i = 0; i < mutations.length; i++) {
        if (mutations[i].addedNodes.length > 0) {
          hasAddedNodes = true;
          break;
        }
      }

      if (!hasAddedNodes) return;

      if (throttleTimeout) return;

      throttleTimeout = setTimeout(function() {
        throttleTimeout = null;
        scanAndClick();
      }, THROTTLE_DELAY_MS);
    });

    mutationObserver.observe(scopedRoot, {
      childList: true,
      subtree: true
    });

    logEvent('ENGINE_STARTED', 'mutation_observer');
  }

  // ============================================
  // FALLBACK POLL
  // ============================================

  function setupFallbackPoll() {
    pollInterval = setInterval(function() {
      scanAndClick();
    }, POLL_INTERVAL_MS);

    logEvent('ENGINE_STARTED', 'fallback_poll');
  }

  // ============================================
  // HEARTBEAT
  // ============================================

  function setupHeartbeat() {
    window.__NOVA_ALIVE = 'NOVA_ACTIVE';

    heartbeatInterval = setInterval(function() {
      logHeartbeat();
      checkLoopDetection();
    }, HEARTBEAT_INTERVAL_MS);

    logHeartbeat();
  }

  // ============================================
  // CLEANUP
  // ============================================

  function cleanup() {
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }

    if (pollInterval) {
      clearInterval(pollInterval);
      pollInterval = null;
    }

    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }

    isRunning = false;
    logEvent('ENGINE_STOPPED', 'cleanup called');
  }

  window.__NOVA_CLEANUP = cleanup;

  // ============================================
  // INITIALIZATION
  // ============================================

  function initialize() {
    if (isRunning) return;

    logEvent('ENGINE_STARTED', 'initializing');

    scopedRoot = findScopedRoot();

    if (!scopedRoot) {
      console.error('[NOVA] ERROR: Could not find scoped root');
      return;
    }

    setupMutationObserver();
    setupFallbackPoll();
    setupHeartbeat();

    scanAndClick();

    isRunning = true;
    logEvent('ENGINE_STARTED', 'ready');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize);
  } else {
    setTimeout(initialize, 100);
  }

})();`;

/**
 * Get the Nova injection script as a template string
 * for injection via Chrome DevTools Protocol or other methods
 */
export function getNovaInjectScript(): string {
  return NOVA_INJECT_SOURCE;
}

/**
 * Raw IIFE source for direct execution
 * Use this for browser console or script tag injection
 */
export const NOVA_INJECT_IIFE = NOVA_INJECT_SOURCE;
