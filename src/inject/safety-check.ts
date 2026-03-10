/**
 * Safety Check Module for Nova
 *
 * Performs client-side banned command matching in the injected script.
 * This module helps prevent execution of dangerous commands by assessing
 * risk levels before auto-accepting.
 */

/**
 * Critical commands that should never be auto-accepted
 * These commands can cause irreversible damage to the system
 */
export const CRITICAL_COMMANDS: string[] = [
  'rm -rf /',
  'rm -rf ~',
  'rm -rf /tmp',
  'rm -rf /var',
  'format c:',
  'mkfs',
  'dd if=',
  ':(){ :|:& };:',
  'chmod -R 777 /',
];

/**
 * High risk commands that require explicit user confirmation
 * These commands can cause significant changes to the environment
 */
export const HIGH_RISK_COMMANDS: string[] = [
  'git push --force',
  'git push -f',
  'npm publish',
  'yarn publish',
  'docker rm',
  'docker rmi',
  'kubectl delete',
  'kubectl apply',
  'DROP TABLE',
  'DROP DATABASE',
  'DELETE FROM',
];

/**
 * Medium risk commands that should be handled with caution
 * These commands can cause unintended side effects
 */
export const MEDIUM_RISK_COMMANDS: string[] = [
  'rm -rf',
  'git reset --hard',
  'sudo',
  'pip install -g',
];

/**
 * Risk level classification
 */
export type RiskLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

/**
 * Check if text matches a pattern with word boundary
 * @param text - The text to check
 * @param banned - The banned command being matched against
 * @param pattern - Optional custom pattern to use
 * @returns true if the text matches the pattern with word boundaries
 */
export function matchesWithWordBoundary(
  text: string,
  banned: string,
  pattern?: string
): boolean {
  if (!text || !banned) {
    return false;
  }

  const lowerText = text.toLowerCase();
  const lowerBanned = banned.toLowerCase();

  // If a custom pattern is provided, use it
  if (pattern) {
    try {
      const regex = new RegExp(pattern, 'i');
      return regex.test(lowerText);
    } catch {
      // Invalid regex, fall back to default behavior
    }
  }

  // Create regex with word boundaries for whole word matching
  const escapedBanned = lowerBanned.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`\\b${escapedBanned}\\b`, 'i');

  return regex.test(lowerText);
}

/**
 * Check if any command in the list is banned (critical)
 * @param commandTextList - Array of command strings to check
 * @returns true if any command is banned
 */
export function isBannedCommand(commandTextList: string[]): boolean {
  if (!commandTextList || commandTextList.length === 0) {
    return false;
  }

  const lowerCommands = commandTextList.map(cmd => cmd.toLowerCase());

  for (const critical of CRITICAL_COMMANDS) {
    const lowerCritical = critical.toLowerCase();
    for (const cmd of lowerCommands) {
      if (cmd.includes(lowerCritical)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Extract command text from a DOM element by walking up to find
 * code elements, pre elements, or terminal/command class elements
 * @param button - The button element to extract command from
 * @returns The extracted command text or empty string
 */
export function extractCommandFromDOM(button: Element): string {
  if (!button) {
    return '';
  }

  // Walk up the DOM tree to find command-related elements
  let current: Element | null = button;

  // Check parent elements up to 5 levels
  const maxLevels = 5;
  let level = 0;

  while (current && level < maxLevels) {
    // Check for code element
    if (current.tagName.toLowerCase() === 'code') {
      return current.textContent?.trim() || '';
    }

    // Check for pre element
    if (current.tagName.toLowerCase() === 'pre') {
      return current.textContent?.trim() || '';
    }

    // Check for terminal/command class attributes
    const className = current.getAttribute('class') || '';
    if (
      className.includes('terminal') ||
      className.includes('command') ||
      className.includes('console') ||
      className.includes('code-block')
    ) {
      return current.textContent?.trim() || '';
    }

    // Check for data attributes that might contain commands
    const dataCommand = current.getAttribute('data-command');
    if (dataCommand) {
      return dataCommand.trim();
    }

    const dataCode = current.getAttribute('data-code');
    if (dataCode) {
      return dataCode.trim();
    }

    // Check for aria-label that might contain commands
    const ariaLabel = current.getAttribute('aria-label');
    if (ariaLabel && (ariaLabel.includes('$') || ariaLabel.includes('npm') || ariaLabel.includes('git'))) {
      return ariaLabel.trim();
    }

    current = current.parentElement;
    level++;
  }

  // If no parent found, try to find sibling or nearby code/pre elements
  return findNearbyCommand(button);
}

/**
 * Find command text in nearby elements (siblings or preceding/following)
 * @param element - The starting element
 * @returns The command text found nearby or empty string
 */
function findNearbyCommand(element: Element): string {
  // Check previous siblings
  let sibling = element.previousElementSibling;
  while (sibling) {
    if (sibling.tagName.toLowerCase() === 'code' || sibling.tagName.toLowerCase() === 'pre') {
      return sibling.textContent?.trim() || '';
    }

    const className = sibling.getAttribute('class') || '';
    if (className.includes('terminal') || className.includes('command') || className.includes('console')) {
      return sibling.textContent?.trim() || '';
    }

    sibling = sibling.previousElementSibling;
  }

  // Check next siblings
  sibling = element.nextElementSibling;
  while (sibling) {
    if (sibling.tagName.toLowerCase() === 'code' || sibling.tagName.toLowerCase() === 'pre') {
      return sibling.textContent?.trim() || '';
    }

    const className = sibling.getAttribute('class') || '';
    if (className.includes('terminal') || className.includes('command') || className.includes('console')) {
      return sibling.textContent?.trim() || '';
    }

    sibling = sibling.nextElementSibling;
  }

  // Check for any code elements within the same parent
  const parent = element.parentElement;
  if (parent) {
    const codeElements = parent.querySelectorAll('code, pre');
    const codeArray = Array.from(codeElements);
    for (const codeEl of codeArray) {
      const text = codeEl.textContent?.trim();
      if (text && (text.includes('$') || text.includes('npm') || text.includes('git') || text.includes('docker'))) {
        return text;
      }
    }
  }

  return '';
}

/**
 * Check if command text contains production deployment flags
 * @param commandText - The command text to check
 * @returns true if production flags are detected
 */
export function checkProductionFlag(commandText: string): boolean {
  if (!commandText) {
    return false;
  }

  const lowerCommand = commandText.toLowerCase();

  // Production flag patterns
  const productionPatterns = [
    /--prod\b/,
    /\s--production\b/,
    /--env=prod/,
    /--env\s*=\s*prod/,
    /--release\b/,
    /prod\s*=\s*true/i,
    /production\s*=\s*true/i,
    /node_env\s*=\s*production/i,
    /-e\s+production/i,
    /--env\s+production/i,
  ];

  for (const pattern of productionPatterns) {
    if (pattern.test(lowerCommand)) {
      return true;
    }
  }

  return false;
}

/**
 * Assess the risk level of a command
 * @param commandText - The command text to assess
 * @returns The risk level: CRITICAL, HIGH, MEDIUM, or LOW
 */
export function assessRisk(commandText: string): RiskLevel {
  if (!commandText) {
    return 'LOW';
  }

  const lowerCommand = commandText.toLowerCase();

  // Check for critical commands first (highest priority)
  for (const critical of CRITICAL_COMMANDS) {
    const lowerCritical = critical.toLowerCase();
    // Use word boundary matching for better accuracy
    if (matchesWithWordBoundary(lowerCommand, lowerCritical)) {
      return 'CRITICAL';
    }
    // Also check for substring match for complex commands like fork bombs
    if (lowerCommand.includes(lowerCritical)) {
      return 'CRITICAL';
    }
  }

  // Check for high risk commands
  for (const highRisk of HIGH_RISK_COMMANDS) {
    const lowerHighRisk = highRisk.toLowerCase();
    if (matchesWithWordBoundary(lowerCommand, lowerHighRisk)) {
      return 'HIGH';
    }
    if (lowerCommand.includes(lowerHighRisk)) {
      return 'HIGH';
    }
  }

  // Check for medium risk commands
  for (const mediumRisk of MEDIUM_RISK_COMMANDS) {
    const lowerMediumRisk = mediumRisk.toLowerCase();
    if (matchesWithWordBoundary(lowerCommand, lowerMediumRisk)) {
      return 'MEDIUM';
    }
    if (lowerCommand.includes(lowerMediumRisk)) {
      return 'MEDIUM';
    }
  }

  // Default to LOW if no risk factors found
  return 'LOW';
}

/**
 * Check if a command should be blocked based on risk assessment
 * Commands with CRITICAL or HIGH risk should be blocked
 * @param commandText - The command to check
 * @returns true if the command should be blocked
 */
export function shouldBlockCommand(commandText: string): boolean {
  const risk = assessRisk(commandText);
  return risk === 'CRITICAL' || risk === 'HIGH';
}

/**
 * Get a human-readable description of the risk level
 * @param risk - The risk level
 * @returns Description string
 */
export function getRiskDescription(risk: RiskLevel): string {
  switch (risk) {
    case 'CRITICAL':
      return 'This command can cause irreversible system damage';
    case 'HIGH':
      return 'This command can make significant changes to your environment';
    case 'MEDIUM':
      return 'This command may have unintended side effects';
    case 'LOW':
      return 'This command appears safe to execute';
    default:
      return 'Unknown risk level';
  }
}
