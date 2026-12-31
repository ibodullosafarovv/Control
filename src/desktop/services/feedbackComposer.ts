import { tr } from '../language';
import type { FeedbackType } from '../types';

/** Pure, renderer-side rules shared by the composer and its tests. */
export const FEEDBACK_TYPES = ['bug', 'feature', 'general'] as const;
export const ALLOWED_SCREENSHOT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
export const MAX_SUBJECT_LENGTH = 120;
export const MAX_DESCRIPTION_LENGTH = 10_000;
export const INSTALLATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ComposerScreenshot {
  name: string;
  size: number;
  mimeType: string;
}

export interface ComposerDraft {
  type: FeedbackType;
  subject: string;
  description: string;
  contactEmail: string;
  screenshot?: ComposerScreenshot | null;
}

export type ComposerErrors = Partial<Record<'type' | 'subject' | 'description' | 'contactEmail' | 'screenshot', string>>;

export function isFeedbackType(value: string): value is FeedbackType {
  return (FEEDBACK_TYPES as readonly string[]).includes(value);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${Number(value.toFixed(1))} ${units[unit]}`;
}

export function validateComposer(draft: ComposerDraft): ComposerErrors {
  const errors: ComposerErrors = {};
  if (!isFeedbackType(draft.type)) errors.type = tr("Choose a feedback type.");

  const subject = draft.subject.trim();
  if (!subject) errors.subject = tr("Add a short subject.");
  else if (subject.length > MAX_SUBJECT_LENGTH) errors.subject = `Keep the subject under ${MAX_SUBJECT_LENGTH} characters.`;

  const description = draft.description.trim();
  if (description.length < 10) errors.description = tr("Tell us a little more (at least 10 characters).");
  else if (description.length > MAX_DESCRIPTION_LENGTH) {
    errors.description = `Keep the description under ${MAX_DESCRIPTION_LENGTH.toLocaleString()} characters.`;
  }

  const email = draft.contactEmail.trim();
  if (email && (email.length > 254 || !EMAIL_PATTERN.test(email))) {
    errors.contactEmail = tr("Enter a valid email, or leave this blank.");
  }

  const screenshot = draft.screenshot;
  if (screenshot) {
    if (!(ALLOWED_SCREENSHOT_TYPES as readonly string[]).includes(screenshot.mimeType)) {
      errors.screenshot = tr("Attach a PNG, JPEG, or WebP image.");
    } else if (screenshot.size <= 0) {
      errors.screenshot = tr("That attachment is empty.");
    } else if (screenshot.size > MAX_SCREENSHOT_BYTES) {
      errors.screenshot = `Screenshots must be ${formatBytes(MAX_SCREENSHOT_BYTES)} or smaller.`;
    }
  }
  return errors;
}

/** Chunked to avoid an oversized spread argument on large attachments. */
export async function encodeFileAsBase64(blob: Blob): Promise<string> {
  if (blob.size > MAX_SCREENSHOT_BYTES) throw new Error(tr("The screenshot is larger than 5 MB."));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}
