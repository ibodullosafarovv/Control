import * as http from 'http';
import { AddressInfo } from 'net';
import * as crypto from 'crypto';
import { bool, id, shape, stringOf } from '../validation';
import { AuthTokens, GOOGLE_SCOPES, GOOGLE_TASKS_SCOPE, GOOGLE_SIGN_IN_UNAVAILABLE, OAuthClientConfig } from './credentials';

/**
 * System-browser OAuth 2.0 flow for a desktop (installed) application.
 *
 * - Authorization happens in the user's default browser (never in a webview).
 * - Redirect target is a short-lived HTTP server bound to 127.0.0.1 on an
 *   ephemeral port (loopback redirect, the pattern Google recommends for
 *   installed apps).
 * - PKCE (S256) + random state protect the callback against code interception
 *   and CSRF. The state/code_verifier never leave this process.
 * - Tokens are returned to the caller (TokenStore) and never exposed over IPC.
 */

export interface OAuthFlowOptions {
  getClientConfig(): OAuthClientConfig | null;
  /** Control account sign-in requests identity without access to Google services. */
  identityOnly?: boolean;
  /** Opens the authorization URL in the system browser. */
  openUrl(url: string): Promise<void> | void;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  /** Fixed loopback port; 0 (default) picks an ephemeral one. */
  port?: number;
  now?: () => number;
  /**
   * Creates the short-lived OAuth callback endpoint. Production uses a
   * loopback HTTP server; tests can supply an in-memory endpoint instead.
   */
  createCallbackListener?: (expectedState: string) => Promise<OAuthCallbackListener>;
}

export interface OAuthCallback {
  code?: string;
  state?: string;
  error?: string;
}

export interface OAuthCallbackListener {
  redirectUri: string;
  wait: Promise<OAuthCallback>;
  close(): void;
}

export type OAuthErrorCode = 'auth_failed' | 'auth_denied' | 'auth_timeout' | 'auth_cancelled' | 'not_configured' | 'connection_in_progress';

export class OAuthError extends Error {
  constructor(
    public readonly code: OAuthErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'OAuthError';
  }
}

export interface OAuthFlowResult {
  tokens: AuthTokens;
  /** Email claim from the id_token/userinfo, when available. */
  email?: string;
}

const verifiedUserInfo = shape({
  sub: stringOf(255, /^[!-~]+$/),
  email: stringOf(320, /^[^\s\x00-\x1f\x7f@]+@[^\s\x00-\x1f\x7f@]+$/),
  email_verified: bool,
}, true);

function base64Url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomToken(bytes = 32): string {
  return base64Url(crypto.randomBytes(bytes));
}

function sha256Base64Url(input: string): string {
  return base64Url(crypto.createHash('sha256').update(input).digest());
}

const CALLBACK_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Control — sign in</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;background:#0b0d14;color:#e5e7eb;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
.card{padding:2rem 2.5rem;border-radius:var(--control-radius-control);background:#12151f;border:1px solid rgba(255,255,255,.1);text-align:center}
h1{font-size:1rem;margin:0 0 .5rem}p{font-size:.85rem;color:#9ca3af;margin:0}</style></head>
<body><div class="card"><h1>Sign-in complete</h1><p>You can close this tab and return to Control.</p></div></body></html>`;

function errorPage(title: string, detail: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Control — sign-in error</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;background:#0b0d14;color:#fca5a5;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
.card{padding:2rem 2.5rem;border-radius:var(--control-radius-control);background:#12151f;border:1px solid rgba(252,165,165,.3);text-align:center;max-width:480px}
h1{font-size:1rem;margin:0 0 .5rem}p{font-size:.85rem;color:#9ca3af;margin:.5rem 0 0}</style></head>
<body><div class="card"><h1>${title}</h1><p>${detail}</p></div></body></html>`;
}

async function createLoopbackCallbackListener(expectedState: string, port = 0): Promise<OAuthCallbackListener> {
  let resolveCallback: (callback: OAuthCallback) => void = () => undefined;
  const wait = new Promise<OAuthCallback>((resolve) => {
    resolveCallback = resolve;
  });
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' || !req.url?.startsWith('/callback?') || req.url.length > 8192) {
      res.writeHead(400).end();
      return;
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/callback') {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end(errorPage('Not found', 'Unexpected request on the sign-in port.'));
      return;
    }
    const callback = {
      code: url.searchParams.get('code') || undefined,
      state: url.searchParams.get('state') || undefined,
      error: url.searchParams.get('error') || undefined,
    };
    const valid = !!callback.code && callback.state === expectedState && !callback.error;
    res.writeHead(valid || callback.error ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      valid ? CALLBACK_PAGE : errorPage(
        callback.error ? 'Sign-in was not completed' : 'Invalid sign-in response',
        callback.error ? 'You can close this tab and return to Control.' : 'State mismatch — please retry the sign-in.'
      )
    );
    if (callback.state === expectedState && url.searchParams.getAll('state').length === 1 &&
        url.searchParams.getAll('code').length <= 1 && (valid || callback.error)) resolveCallback(callback);
  });

  const listeningPort = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
  return {
    redirectUri: `http://127.0.0.1:${listeningPort}/callback`,
    wait,
    close: () => server.close(),
  };
}

function waitForCallback(promise: Promise<OAuthCallback>, timeoutMs: number, signal: AbortSignal): Promise<OAuthCallback> {
  signal.throwIfAborted();
  let timer: ReturnType<typeof setTimeout>;
  let abort: () => void;
  return new Promise<OAuthCallback>((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(
      () => reject(new OAuthError('auth_timeout', 'Google sign-in timed out. Please try again.')),
      timeoutMs
    );
    void promise.then(resolve, reject);
  }).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  });
}

export class OAuthFlow {
  private controller: AbortController | null = null;

  constructor(private readonly opts: OAuthFlowOptions) {}

  get inProgress(): boolean {
    return this.controller !== null;
  }

  cancel(): void {
    this.controller?.abort(new OAuthError('auth_cancelled', 'Google sign-in was cancelled.'));
  }

  /**
   * Run the full authorization flow. Rejects with OAuthError carrying a
   * user-presentable code.
   */
  async authorize(includeTasks = false): Promise<OAuthFlowResult> {
    if (this.controller) {
      throw new OAuthError('connection_in_progress', 'A Google sign-in is already in progress.');
    }
    const controller = new AbortController();
    this.controller = controller;
    try {
      const result = await this.run(controller.signal, includeTasks);
      controller.signal.throwIfAborted();
      return result;
    } catch (err) {
      controller.signal.throwIfAborted();
      throw err;
    } finally {
      this.controller = null;
    }
  }

  private async run(signal: AbortSignal, includeTasks: boolean): Promise<OAuthFlowResult> {
    const client = this.opts.getClientConfig();
    if (!client) {
      throw new OAuthError('not_configured', GOOGLE_SIGN_IN_UNAVAILABLE);
    }

    const fetchFn = this.opts.fetchFn ?? fetch;
    const timeoutMs = this.opts.timeoutMs ?? 5 * 60 * 1000;
    const now = this.opts.now ?? (() => Date.now());

    const codeVerifier = randomToken(48);
    const codeChallenge = sha256Base64Url(codeVerifier);
    const state = randomToken(32);

    const listener = await (this.opts.createCallbackListener
      ? this.opts.createCallbackListener(state)
      : createLoopbackCallbackListener(state, this.opts.port));

    try {
      signal.throwIfAborted();
      const { redirectUri } = listener;

      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', client.clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      const identityOnly = this.opts.identityOnly === true;
      const requestedScopes = identityOnly ? 'openid email' :
        includeTasks ? `${GOOGLE_SCOPES} ${GOOGLE_TASKS_SCOPE}` : GOOGLE_SCOPES;
      authUrl.searchParams.set('scope', requestedScopes);
      authUrl.searchParams.set('access_type', identityOnly ? 'online' : 'offline');
      authUrl.searchParams.set('prompt', identityOnly ? 'select_account' : 'select_account consent');
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');

      await this.opts.openUrl(authUrl.toString());

      const callback = await waitForCallback(listener.wait, timeoutMs, signal);
      signal.throwIfAborted();
      if (callback.error) {
        throw new OAuthError(
          callback.error === 'access_denied' ? 'auth_denied' : 'auth_failed',
          callback.error === 'access_denied'
            ? 'Google sign-in was cancelled or denied.'
            : 'Google could not complete authorization.'
        );
      }
      if (!callback.code || callback.state !== state) {
        throw new OAuthError('auth_failed', 'OAuth callback failed state validation.');
      }
      const { code } = callback;

      const body = new URLSearchParams({
        code,
        client_id: client.clientId,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: codeVerifier,
      });
      if (client.clientSecret) body.set('client_secret', client.clientSecret);

      const res = await fetchFn('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      });
      const json = (await res.json()) as Record<string, unknown>;
      if (!res.ok || typeof json.access_token !== 'string') {
        const errCode = typeof json.error === 'string' ? json.error : '';
        const denied = errCode === 'access_denied';
        if (errCode === 'invalid_client') {
          throw new OAuthError(
            'auth_failed',
            'Google rejected this build’s sign-in configuration (invalid_client).'
          );
        }
        throw new OAuthError(
          denied ? 'auth_denied' : 'auth_failed',
          denied ? 'Google denied access.' : `Google token exchange failed (HTTP ${res.status}).`
        );
      }

      const nowMs = now();
      const tokens: AuthTokens = {
        accessToken: json.access_token as string,
        refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : undefined,
        expiresAt: nowMs + (typeof json.expires_in === 'number' ? json.expires_in : 3600) * 1000,
        scope: typeof json.scope === 'string' ? json.scope : requestedScopes,
        tokenType: typeof json.token_type === 'string' ? json.token_type : undefined,
        obtainedAt: new Date(nowMs).toISOString(),
      };

      if (identityOnly) {
        const info = await this.fetchUserInfo(tokens.accessToken, fetchFn, signal);
        if (!verifiedUserInfo(info) || !info.email_verified) {
          throw new OAuthError('auth_failed', 'Google did not return a verified email. Choose another account and try again.');
        }
        tokens.accountId = info.sub;
        return { tokens, email: info.email };
      }

      // Claims arrive directly from Google's token/UserInfo endpoints over TLS.
      const claims = typeof json.id_token === 'string' ? accountFromIdToken(json.id_token) : {};
      const info = claims.sub && claims.email ? claims :
        await this.fetchUserInfo(tokens.accessToken, fetchFn, signal).catch(() => ({}));
      const subject = ('sub' in info ? info.sub : undefined) ?? claims.sub;
      const email = ('email' in info ? info.email : undefined) ?? claims.email;
      tokens.accountId = id(subject) && /^[!-~]{1,255}$/.test(subject) ? subject : undefined;
      return { tokens, email: typeof email === 'string' ? email : undefined };
    } finally {
      listener.close();
    }
  }

  private async fetchUserInfo(accessToken: string, fetchFn: typeof fetch, signal: AbortSignal): Promise<{ sub?: string; email?: string }> {
    const res = await fetchFn('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
    return res.ok ? await res.json() : {};
  }
}

function accountFromIdToken(idToken: string): { sub?: string; email?: string } {
  try {
    const payload = idToken.split('.')[1];
    if (!payload) return {};
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf-8')) ?? {};
  } catch {
    return {};
  }
}

/** Refresh the access token (single-use helper; callers serialize access). */
export async function refreshTokens(
  client: OAuthClientConfig,
  refreshToken: string,
  fetchFn: typeof fetch = fetch
): Promise<AuthTokens> {
  const body = new URLSearchParams({
    client_id: client.clientId,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  if (client.clientSecret) body.set('client_secret', client.clientSecret);

  const res = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok || typeof json.access_token !== 'string') {
    const err = typeof json.error === 'string' ? json.error : String(res.status);
    const e = new Error(`Google token refresh failed (HTTP ${res.status}).`) as Error & {
      code?: string;
      permanent?: boolean;
    };
    // invalid_grant ⇒ refresh token revoked/expired — requires re-authorization.
    e.code = err;
    e.permanent = err === 'invalid_grant' || err === 'unauthorized_client';
    throw e;
  }
  const now = Date.now();
  return {
    accessToken: json.access_token as string,
    // Google does not rotate refresh tokens here; keep the original.
    refreshToken,
    expiresAt: now + (typeof json.expires_in === 'number' ? json.expires_in : 3600) * 1000,
    scope: typeof json.scope === 'string' ? json.scope : undefined,
    tokenType: typeof json.token_type === 'string' ? json.token_type : undefined,
    obtainedAt: new Date(now).toISOString(),
  };
}

/** Revoke a token (access or refresh) at Google. Best-effort. */
export async function revokeToken(token: string, fetchFn: typeof fetch = fetch): Promise<void> {
  try {
    await fetchFn('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    /* best effort — local credentials are cleared regardless */
  }
}
