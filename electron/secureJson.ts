import type { Cipher } from './google/credentials';

/**
 * Encrypted JSON envelope for files that hold Google user data. The payload is
 * encrypted with the OS credential service (Electron safeStorage). There is no
 * plaintext mode: `seal` returns null when encryption is unavailable and the
 * caller must not write the data.
 */
const FORMAT = 'control-encrypted';

interface Envelope { format: typeof FORMAT; v: 1; data: string }

function isEnvelope(value: unknown): value is Envelope {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return v.format === FORMAT && v.v === 1 && typeof v.data === 'string' &&
    /^[A-Za-z0-9+/]*={0,2}$/.test(v.data);
}

export function seal(cipher: Cipher, value: unknown): string | null {
  if (!cipher.secure) return null;
  const encrypted = cipher.encrypt(Buffer.from(JSON.stringify(value), 'utf8'));
  if (!encrypted || !encrypted.length) return null;
  return JSON.stringify({ format: FORMAT, v: 1, data: encrypted.toString('base64') });
}

/**
 * `plain`: a legacy file written before encryption (caller migrates it).
 * `locked`: encrypted, but the OS cannot decrypt right now.
 * `unreadable`: damaged or encrypted with a key this device no longer has.
 */
export type Opened =
  | { status: 'ok'; value: unknown }
  | { status: 'plain'; value: unknown }
  | { status: 'locked' }
  | { status: 'unreadable' };

export function open(cipher: Cipher, text: string): Opened {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return { status: 'unreadable' }; }
  if (!isEnvelope(parsed)) return { status: 'plain', value: parsed };
  if (!cipher.secure) return { status: 'locked' };
  const plain = cipher.decrypt(Buffer.from(parsed.data, 'base64'));
  if (!plain) return { status: 'unreadable' };
  try { return { status: 'ok', value: JSON.parse(plain.toString('utf8')) }; } catch { return { status: 'unreadable' }; }
}

export function isSealed(text: string): boolean {
  try { return isEnvelope(JSON.parse(text)); } catch { return false; }
}
