import { literal, optional, shape, line, str } from './validation';
import { atomicText, readText } from './safeFiles';
import * as fs from 'fs';
import * as path from 'path';
import type { ControlAppData } from '../src/types';
import { dataPath } from './platform';

export type HelperPromptOutcome = 'installed' | 'declined' | 'failed';

export interface HelperPromptState {
  /** ISO timestamp of the one automatic offer. Presence means never auto-offer again. */
  offeredAt?: string;
  outcome?: HelperPromptOutcome;
  error?: string;
}

/**
 * Main-process-owned state for the one-time helper offer. Kept outside
 * data.json so a renderer save can never resurrect the prompt.
 */
export const HELPER_PROMPT_STATE_FILE = dataPath('blocking-helper-prompt.json');

export function readHelperPromptState(): HelperPromptState {
  try {
    const parsed = JSON.parse(readText(HELPER_PROMPT_STATE_FILE, 32_768));
    return shape<HelperPromptState>({ offeredAt: optional(line), outcome: optional(literal('installed', 'declined', 'failed')),
      error: optional(str) })(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function writeHelperPromptState(state: HelperPromptState): void {
  try {
    fs.mkdirSync(path.dirname(HELPER_PROMPT_STATE_FILE), { recursive: true });
    atomicText(HELPER_PROMPT_STATE_FILE, JSON.stringify(state));
  } catch (err) {
    console.warn('Unable to persist blocking-helper prompt state:', err);
  }
}

/** True when at least one mode/session actually asks for web or app blocking. */
export function hasBlockingRules(
  data: Pick<ControlAppData, 'modes' | 'activeSession'>
): boolean {
  const active = data.activeSession;
  if (
    active &&
    ((active.blocklist?.length ?? 0) > 0 || (active.blockedApps?.length ?? 0) > 0)
  ) {
    return true;
  }
  return (data.modes || []).some(
    (mode) =>
      (mode.blocklist?.length ?? 0) > 0 || (mode.blockedApps?.length ?? 0) > 0
  );
}

export interface HelperPromptEligibility {
  helperInstalled: boolean;
  promptState: HelperPromptState;
  blockingEnabled: boolean;
  hasRules: boolean;
  setupCompleted: boolean;
  isPackaged: boolean;
  envDisabled?: boolean;
}

/**
 * Exactly one automatic offer per install. Declining, cancelling the macOS
 * auth dialog, or a failed install is recorded as "offered"; the only later
 * retry is the explicit Shield → One-Time Privilege Helper control.
 */
export function shouldOfferHelperInstall(input: HelperPromptEligibility): boolean {
  if (input.envDisabled) return false;
  if (!input.isPackaged) return false;
  if (input.helperInstalled) return false;
  if (input.promptState.offeredAt) return false;
  if (!input.blockingEnabled) return false;
  if (!input.setupCompleted) return false;
  if (!input.hasRules) return false;
  return true;
}
