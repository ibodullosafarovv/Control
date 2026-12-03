import { atomicText, readText } from '../safeFiles';
import { bool, line, literal, num, optional, shape, stringOf } from '../validation';
import * as fs from 'fs';
import * as path from 'path';
import { DATA_DIR } from '../platform';

/**
 * OAuth credential storage for Google Calendar.
 *
 * - Access/refresh tokens are encrypted with an injected cipher (Electron
 *   safeStorage → OS credential store on macOS) before touching disk.
 * - The OAuth client configuration is read in the main process from
 *   environment variables, a local override, or the app bundle.
 *
 * This module deliberately has no `electron` import so it can be unit tested;
 * service.ts wires in the safeStorage-backed cipher.
 */

export interface AuthTokens {
  accountId?: string;
  clientId?: string;
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
  scope?: string;
  tokenType?: string;
  obtainedAt: string;
}

export interface Cipher {
  /** Returns null when encryption is unavailable (caller falls back safely). */
  encrypt(plain: Buffer): Buffer | null;
  decrypt(data: Buffer): Buffer | null;
  /** True when backed by the OS credential store (safeStorage). */
  secure: boolean;
  /** When set, a token file stored without encryption is never read back. */
  refusePlain?: boolean;
}

export interface OAuthClientConfig {
  clientId: string;
  clientSecret?: string;
}

export interface ClientConfigResult {
  config: OAuthClientConfig | null;
  source?: 'environment' | 'config-file' | 'bundled';
}

export const GOOGLE_SIGN_IN_UNAVAILABLE = 'Google sign-in is unavailable in this build.';

export const GOOGLE_TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'openid',
  'email',
].join(' ');

const CLIENT_ID_PATTERN = /^[0-9a-zA-Z._\-]+\.apps\.googleusercontent\.com$/;
const base64 = stringOf(1_400_000, /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/);
const tokenEnvelope = shape<{ v: 1; secure?: boolean; data: string }>({
  v: literal(1),
  secure: optional(bool),
  data: base64,
});
const authTokens = shape<AuthTokens>({
  accountId: optional(line),
  clientId: optional(line),
  accessToken: line,
  refreshToken: optional(line),
  expiresAt: num,
  scope: optional(line),
  tokenType: optional(line),
  obtainedAt: line,
});

export function isValidClientId(clientId: string): boolean {
  return typeof clientId === 'string' && CLIENT_ID_PATTERN.test(clientId.trim());
}

/** Cipher fallback used when the OS keychain is unavailable. Not encrypted. */
export const plainCipher: Cipher = {
  encrypt: (plain) => plain,
  decrypt: (data) => data,
  secure: false,
};

/**
 * Used when the operating system cannot encrypt secrets. Google credentials are
 * not written to disk at all in that case, and legacy unencrypted files are
 * ignored until encryption becomes available (then they are re-saved encrypted).
 */
export const unavailableCipher: Cipher = {
  encrypt: () => null,
  decrypt: () => null,
  secure: false,
  refusePlain: true,
};

export class TokenStore {
  private cache: AuthTokens | null | undefined;
  private storedSecurely = false;

  constructor(
    private readonly filePath: string,
    private readonly cipher: Cipher,
    private readonly now: () => number = () => Date.now(),
    /** Called with tokens from a plaintext file that was deleted because it cannot be encrypted. */
    private readonly onDiscardPlain?: (tokens: AuthTokens) => void
  ) {}

  get usesSecureStorage(): boolean {
    return this.storedSecurely;
  }

  load(): AuthTokens | null {
    if (this.cache !== undefined) return this.cache;
    try {
      if (!fs.existsSync(this.filePath)) {
        this.cache = null;
        return null;
      }
      const raw = readText(this.filePath);
      const envelope: unknown = JSON.parse(raw);
      if (!tokenEnvelope(envelope)) {
        this.cache = null;
        return null;
      }
      const buf = Buffer.from(envelope.data, 'base64');
      if (!envelope.secure && this.cipher.refusePlain) {
        // Legacy unencrypted tokens cannot be protected on this device: delete them.
        let legacy: unknown;
        try { legacy = JSON.parse(buf.toString('utf-8')); } catch { legacy = null; }
        this.clear();
        if (authTokens(legacy) && legacy.accessToken) this.onDiscardPlain?.(legacy);
        return null;
      }
      const plain = envelope.secure ? (this.cipher.secure ? this.cipher.decrypt(buf) : null) : buf;
      if (!plain) {
        this.cache = null;
        return null;
      }
      const tokens: unknown = JSON.parse(plain.toString('utf-8'));
      if (!authTokens(tokens) || !tokens.accessToken) {
        this.cache = null;
        return null;
      }
      this.cache = tokens;
      this.storedSecurely = envelope.secure === true;
      if (!this.storedSecurely && this.cipher.secure) this.save(tokens);
      return tokens;
    } catch (err) {
      console.warn('[gcal] Failed to read stored credentials:', err instanceof Error ? err.message : err);
      this.cache = null;
      return null;
    }
  }

  save(tokens: AuthTokens): boolean {
    try {
      if (!authTokens(tokens) || !tokens.accessToken) return false;
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const plain = Buffer.from(JSON.stringify(tokens), 'utf-8');
      const enc = this.cipher.encrypt(plain);
      if (!enc) return false;
      const envelope = JSON.stringify({
        v: 1,
        secure: this.cipher.secure,
        data: enc.toString('base64'),
      });
      atomicText(this.filePath, envelope);
      this.cache = tokens;
      this.storedSecurely = this.cipher.secure;
      return true;
    } catch (err) {
      console.warn('[gcal] Failed to store credentials:', err instanceof Error ? err.message : err);
      return false;
    }
  }

  clear(): void {
    this.cache = null;
    this.storedSecurely = false;
    try {
      if (fs.existsSync(this.filePath)) fs.unlinkSync(this.filePath);
    } catch {
      /* best effort */
    }
  }

  /** In-memory only update (used after refresh to avoid disk churn). */
  setCached(tokens: AuthTokens | null): void {
    this.cache = tokens;
  }
}

/**
 * Resolve developer-supplied OAuth client credentials.
 * Bundled configuration takes precedence over development and legacy settings.
 *
 * Environment and legacy local settings remain a fallback for development builds.
 */
export function resolveClientConfig(
  env: NodeJS.ProcessEnv = process.env,
  configDir: string = DATA_DIR,
  bundledDir: string = path.join(__dirname, 'bundled')
): ClientConfigResult {
  const bundled = readConfigFile(bundledDir);
  if (bundled?.clientId) {
    return { config: { clientId: bundled.clientId, clientSecret: bundled.clientSecret }, source: 'bundled' };
  }
  const fileCfg = readConfigFile(configDir);
  const envId = (env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  if (isValidClientId(envId)) {
    const envSecret = (env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim() || undefined;
    return {
      config: {
        clientId: envId,
        clientSecret: envSecret ?? fileCfg?.clientSecret,
      },
      source: 'environment',
    };
  }
  if (fileCfg?.clientId) {
    return {
      config: { clientId: fileCfg.clientId, clientSecret: fileCfg.clientSecret },
      source: 'config-file',
    };
  }
  return { config: null };
}

function readConfigFile(configDir: string): { clientId?: string; clientSecret?: string } | null {
  try {
    const file = path.join(configDir, 'google-oauth.json');
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(readText(file)) as {
      clientId?: string;
      clientSecret?: string;
    };
    const out: { clientId?: string; clientSecret?: string } = {};
    if (parsed.clientId && isValidClientId(parsed.clientId)) out.clientId = parsed.clientId!.trim();
    if (line(parsed.clientSecret) && parsed.clientSecret.trim()) out.clientSecret = parsed.clientSecret!.trim();
    return out.clientId || out.clientSecret ? out : null;
  } catch (err) {
    console.warn('[gcal] Failed to read google-oauth.json:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Remove the stored OAuth client (id + secret). Idempotent; env-provided config is unaffected. */
export function clearClientConfig(
  configDir: string = DATA_DIR
): { success: boolean; error?: string; removed?: boolean } {
  try {
    const file = path.join(configDir, 'google-oauth.json');
    if (!fs.existsSync(file)) return { success: true, removed: false };
    let existing: Record<string, unknown> = {};
    try {
      existing = JSON.parse(readText(file)) || {};
    } catch {
      existing = {};
    }
    const had = 'clientId' in existing || 'clientSecret' in existing;
    delete existing.clientId;
    delete existing.clientSecret;
    if (Object.keys(existing).length === 0) {
      fs.unlinkSync(file);
    } else {
      atomicText(file, JSON.stringify(existing, null, 2));
    }
    return { success: true, removed: had };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Persist a user-supplied client id (main process only; never sent back to the renderer beyond a boolean). */
export function saveClientConfig(
  clientId: string,
  configDir: string = DATA_DIR,
  clientSecret?: string
): { success: boolean; error?: string } {
  if (!isValidClientId(clientId)) {
    return { success: false, error: 'Invalid Google OAuth Client ID format.' };
  }
  try {
    if (!fs.existsSync(configDir)) fs.mkdirSync(configDir, { recursive: true });
    const file = path.join(configDir, 'google-oauth.json');
    let existing: Record<string, unknown> = {};
    try {
      if (fs.existsSync(file)) existing = JSON.parse(readText(file)) || {};
    } catch {
      existing = {};
    }
    const nextId = clientId.trim();
    if (clientSecret !== undefined || nextId !== existing.clientId) {
      if (clientSecret?.trim()) existing.clientSecret = clientSecret.trim();
      else delete existing.clientSecret;
    }
    existing.clientId = nextId;
    atomicText(file, JSON.stringify(existing, null, 2));
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
