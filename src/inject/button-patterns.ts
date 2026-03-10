/**
 * Button Patterns Registry for Nova
 *
 * Defines the pattern registry for detecting accept/reject buttons on web pages.
 * Patterns are sorted by priority for optimal matching.
 */

/**
 * Interface for accept button patterns
 */
export interface AcceptPattern {
  text: string;
  matchType: 'exact' | 'startsWith' | 'contains';
  priority: number;
}

/**
 * Accept button patterns sorted by priority (descending)
 * Higher priority patterns are checked first
 */
export const ACCEPT_PATTERNS: AcceptPattern[] = [
  { text: 'accept all', matchType: 'contains', priority: 10 },
  { text: 'accept', matchType: 'startsWith', priority: 9 },
  { text: 'run command', matchType: 'contains', priority: 8 },
  { text: 'run', matchType: 'startsWith', priority: 7 },
  { text: 'allow', matchType: 'startsWith', priority: 6 },
  { text: 'proceed', matchType: 'startsWith', priority: 6 },
  { text: 'continue', matchType: 'startsWith', priority: 5 },
  { text: 'approve', matchType: 'startsWith', priority: 5 },
  { text: 'retry', matchType: 'startsWith', priority: 3 },
  { text: 'yes', matchType: 'exact', priority: 2 },
];

/**
 * Reject button patterns for exclusion
 * Buttons matching these patterns should not be auto-clicked
 */
export const REJECT_PATTERNS: string[] = [
  'reject',
  'deny',
  'cancel',
  'stop',
  'abort',
  'dismiss',
];

/**
 * Check if a text matches a pattern with word boundary
 * @param text - The text to check
 * @param pattern - The pattern to match against
 * @returns true if the text matches the pattern with word boundaries
 */
export function matchesWithWordBoundary(text: string, pattern: string): boolean {
  if (!text || !pattern) {
    return false;
  }

  const lowerText = text.toLowerCase();
  const lowerPattern = pattern.toLowerCase();

  // Create regex with word boundaries for whole word matching
  const escapedPattern = lowerPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`\\b${escapedPattern}\\b`, 'i');

  return regex.test(lowerText);
}

/**
 * Check if a text matches an accept pattern
 * @param text - The text to check
 * @param pattern - The accept pattern to match against
 * @returns true if the text matches the pattern according to its matchType
 */
export function matchesAcceptPattern(text: string, pattern: AcceptPattern): boolean {
  if (!text || !pattern) {
    return false;
  }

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

/**
 * Check if a text matches any reject pattern
 * @param text - The text to check
 * @returns true if the text matches any reject pattern
 */
export function matchesRejectPattern(text: string): boolean {
  if (!text) {
    return false;
  }

  const lowerText = text.toLowerCase();

  return REJECT_PATTERNS.some(rejectPattern =>
    matchesWithWordBoundary(lowerText, rejectPattern)
  );
}

/**
 * Check if an element is visible
 * @param element - The element to check
 * @returns true if the element is visible
 */
function isElementVisible(element: Element): boolean {
  const htmlElement = element as HTMLElement;

  if (!htmlElement) {
    return false;
  }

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

/**
 * Check if an element is enabled (not disabled)
 * @param element - The element to check
 * @returns true if the element is enabled
 */
function isElementEnabled(element: Element): boolean {
  const htmlElement = element as HTMLButtonElement | HTMLInputElement;

  if (!htmlElement) {
    return true; // Non-form elements are considered enabled
  }

  // Check for disabled attribute
  if (htmlElement.disabled) {
    return false;
  }

  // Check for aria-disabled
  const ariaDisabled = htmlElement.getAttribute('aria-disabled');
  if (ariaDisabled && ariaDisabled.toLowerCase() === 'true') {
    return false;
  }

  return true;
}

/**
 * Check if an element is still in cooldown (recently clicked)
 * @param element - The element to check
 * @returns true if the element is in cooldown
 */
function isInCooldown(element: Element): boolean {
  const htmlElement = element as HTMLElement;
  const now = Date.now();
  const cooldownPeriod = 2000; // 2 seconds cooldown

  // Check data attribute for last clicked time
  const lastClicked = htmlElement.getAttribute('data-nova-clicked');
  if (lastClicked) {
    const clickedTime = parseInt(lastClicked, 10);
    if (!isNaN(clickedTime) && (now - clickedTime) < cooldownPeriod) {
      return true;
    }
  }

  return false;
}

/**
 * Get the text content of an element including all variations
 * @param element - The element to get text from
 * @returns The text content of the element
 */
function getElementText(element: Element): string {
  const htmlElement = element as HTMLElement;

  // Try to get text content
  let text = htmlElement.textContent || '';

  // If empty, try value attribute (for inputs)
  if (!text) {
    const value = htmlElement.getAttribute('value');
    if (value) {
      text = value;
    }
  }

  // If still empty, try aria-label
  if (!text) {
    const ariaLabel = htmlElement.getAttribute('aria-label');
    if (ariaLabel) {
      text = ariaLabel;
    }
  }

  return text.trim();
}

/**
 * Check if an element matches any accept pattern
 * @param element - The element to check
 * @returns true if the element matches any accept pattern and is not a reject button
 */
function matchesAcceptButton(element: Element): boolean {
  const text = getElementText(element);

  if (!text) {
    return false;
  }

  // First check if it matches any reject pattern
  if (matchesRejectPattern(text)) {
    return false;
  }

  // Check if it matches any accept pattern
  return ACCEPT_PATTERNS.some(pattern => matchesAcceptPattern(text, pattern));
}

/**
 * Find the best accept button from a scoped root element
 * Uses TreeWalker to traverse the DOM tree and find visible, enabled buttons
 * @param rootElement - The root element to search from
 * @returns The best matching accept button element or null
 */
export function findBestAcceptButton(rootElement: Element): Element | null {
  if (!rootElement) {
    return null;
  }

  // Create TreeWalker to find all button-like elements
  const walker = document.createTreeWalker(
    rootElement,
    NodeFilter.SHOW_ELEMENT,
    {
      acceptNode: (node: Node): number => {
        const element = node as Element;
        const tagName = element.tagName.toLowerCase();

        // Accept button, input type=button/submit/image, and anchor tags
        if (tagName === 'button' || tagName === 'a') {
          return NodeFilter.FILTER_ACCEPT;
        }

        // Accept input elements with button-like types
        if (tagName === 'input') {
          const input = element as HTMLInputElement;
          const type = input.type?.toLowerCase();
          if (type === 'submit' || type === 'button' || type === 'image') {
            return NodeFilter.FILTER_ACCEPT;
          }
        }

        // Accept elements with button roles
        const role = element.getAttribute('role');
        if (role === 'button' || role === 'menuitem') {
          return NodeFilter.FILTER_ACCEPT;
        }

        return NodeFilter.FILTER_SKIP;
      }
    }
  );

  let currentNode: Node | null = walker.currentNode;
  const candidates: { element: Element; priority: number }[] = [];

  // Iterate through all potential button elements
  while (currentNode) {
    const element = currentNode as Element;

    // Check visibility, enabled state, and cooldown
    if (isElementVisible(element) && isElementEnabled(element) && !isInCooldown(element)) {
      const text = getElementText(element);

      // Find the highest matching priority
      for (const pattern of ACCEPT_PATTERNS) {
        if (matchesAcceptPattern(text, pattern) && !matchesRejectPattern(text)) {
          candidates.push({ element, priority: pattern.priority });
          break;
        }
      }
    }

    currentNode = walker.nextNode();
  }

  // Sort by priority (descending) and return the best match
  if (candidates.length > 0) {
    candidates.sort((a, b) => b.priority - a.priority);
    return candidates[0].element;
  }

  return null;
}

/**
 * Find all accept buttons in a scoped root element
 * @param rootElement - The root element to search from
 * @returns Array of accept button elements
 */
export function findAllAcceptButtons(rootElement: Element): Element[] {
  if (!rootElement) {
    return [];
  }

  const walker = document.createTreeWalker(
    rootElement,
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

    if (isElementVisible(element) && isElementEnabled(element) && !isInCooldown(element)) {
      if (matchesAcceptButton(element)) {
        buttons.push(element);
      }
    }

    currentNode = walker.nextNode();
  }

  return buttons;
}
