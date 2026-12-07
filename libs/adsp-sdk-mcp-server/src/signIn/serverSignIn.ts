import { UrlElicitationRequiredError } from '@modelcontextprotocol/sdk/types.js';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { InvalidTokenError, issuerFor, TokenVerifier } from '../auth';
import { createMemorySignInStore, SignInStore } from './store';

const PENDING_TTL_MS = 10 * 60_000;
// A token this close to expiry is refreshed first, so it can't run out during the upstream call.
const ACCESS_TOKEN_MARGIN_MS = 30_000;
const SIGN_IN_MESSAGE = 'Sign in to ADSP in your browser to continue.';
// Longer than one token request, so a replica that dies mid-refresh releases the lock by expiry rather than at once.
const REFRESH_LOCK_TTL_MS = 15_000;
// Counted in steps, not against the clock, so an injected clock that does not advance still terminates.
const REFRESH_WAIT_STEP_MS = 50;
const REFRESH_WAIT_STEPS = 100;

export interface ServerTokenRequest {
  /** From the caller's verified token, never from a request parameter. */
  callerSub: string;
  realm: string;
  clientId: string;
}

export interface ServerToken {
  accessToken: string;
  email?: string;
  /** True only when the token says Keycloak verified `email`. */
  emailVerified?: boolean;
}

/** Where a browser goes after a sign-in a page on this server started, rather than a tool call. */
export interface PageSignInTarget {
  page: 'tenant-confirmation';
  id: string;
}

/** Safe to log: the message never contains a token, code, verifier or state. */
export class SignInFailedError extends Error {}

export class SignInLinkExpiredError extends SignInFailedError {
  constructor() {
    super('The sign-in link is unknown, expired or already used');
  }
}

export interface ServerSignIn {
  /** Throws UrlElicitationRequiredError while the caller hasn't signed in to `realm` through this server. */
  getToken(request: ServerTokenRequest): Promise<ServerToken>;
  /** Like getToken, refreshing if it must, but resolves to undefined instead of asking the caller to sign in. */
  findToken(request: ServerTokenRequest): Promise<ServerToken | undefined>;
  /** Drops the caller's token, after an upstream rejected it. */
  forget(callerSub: string, realm: string): Promise<void>;
  /**
   * Starts a sign-in that a page on this server sends the browser through, and returns its state for /oauth/start.
   * Leaves the caller's pending tool sign-in alone, and completing it answers no elicitation.
   */
  beginPageSignIn(request: ServerTokenRequest, returnTo: PageSignInTarget): Promise<string>;
  /** Where /oauth/start sends the browser; undefined for an unknown or expired state. */
  authorizationUrl(state: string): Promise<string | undefined>;
  /**
   * Uses up the state either way. Stores the token only if it is for the same caller and client. Resolves to the page
   * a page sign-in was started for, and to undefined for a tool sign-in.
   */
  completeSignIn(state: string, code: string): Promise<PageSignInTarget | undefined>;
  cancelSignIn(state: string): Promise<void>;
}

export interface ServerSignInOptions {
  accessServiceUrl: string;
  publicUrl: string;
  verifier: TokenVerifier;
  store?: SignInStore;
  fetchTimeoutMs?: number;
  now?: () => number;
  /** Called once the caller's token is stored, with the elicitation their sign-in answered. */
  onSignedIn?: (callerSub: string, elicitationId: string) => void;
}

interface PendingSignIn extends ServerTokenRequest {
  /** Absent for a page sign-in, which answers no elicitation. */
  elicitationId?: string;
  codeVerifier: string;
  returnTo?: PageSignInTarget;
}

interface StoredToken extends ServerToken {
  clientId: string;
  accessExpiresAt: number;
  refreshToken?: string;
  refreshExpiresAt: number;
}

interface TokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  refresh_expires_in?: unknown;
}

// Realms never contain ':', so the caller's sub can't make two keys collide.
type CallerRealm = Pick<ServerTokenRequest, 'callerSub' | 'realm'>;
const tokenKey = ({ callerSub, realm }: CallerRealm) => `token:${realm}:${callerSub}`;
const pendingForKey = ({ callerSub, realm }: CallerRealm) => `pending-for:${realm}:${callerSub}`;
const pendingKey = (state: string) => `pending:${state}`;

const randomToken = () => randomBytes(32).toString('base64url');
const challengeFor = (codeVerifier: string) => createHash('sha256').update(codeVerifier).digest('base64url');
const toServerToken = ({ accessToken, email, emailVerified }: StoredToken): ServerToken => ({
  accessToken,
  email,
  emailVerified,
});

/** Signs callers in through this server's own client, and keeps their tokens so tools can call ADSP as them. */
export function createServerSignIn({
  accessServiceUrl,
  publicUrl,
  verifier,
  store = createMemorySignInStore(),
  fetchTimeoutMs = 10_000,
  now = Date.now,
  onSignedIn,
}: ServerSignInOptions): ServerSignIn {
  const redirectUri = `${publicUrl}/oauth/callback`;
  // Keycloak rotates refresh tokens, so two refreshes racing with the same one would end the caller's session.
  const refreshing = new Map<string, Promise<StoredToken | undefined>>();
  const endpoint = (realm: string, path: 'auth' | 'token') => {
    const val = `${issuerFor(accessServiceUrl, realm)}/protocol/openid-connect/${path}`;
    return val;
  };

  async function requestTokens(realm: string, params: Record<string, string>): Promise<TokenResponse> {
    const response = await fetch(endpoint(realm, 'token'), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(fetchTimeoutMs),
    });
    if (!response.ok) {
      throw new SignInFailedError(`Keycloak refused the token request with status ${response.status}`);
    }
    return (await response.json()) as TokenResponse;
  }

  async function toStoredToken(
    request: ServerTokenRequest,
    body: TokenResponse,
    issuedAt: number,
  ): Promise<StoredToken> {
    if (typeof body.access_token !== 'string') {
      throw new SignInFailedError('Keycloak returned no access token');
    }
    let extra: Record<string, unknown>;
    let expiresAt: number | undefined;
    try {
      ({ extra = {}, expiresAt } = await verifier.verify(request.realm, body.access_token, {
        clientId: request.clientId,
      }));
    } catch (err) {
      if (err instanceof InvalidTokenError) {
        throw new SignInFailedError(`Keycloak returned an invalid token: ${err.message}`);
      }
      throw err;
    }
    if (extra['sub'] !== request.callerSub) {
      throw new SignInFailedError('Keycloak returned a token for another user');
    }

    const refreshLifetimeSeconds = typeof body.refresh_expires_in === 'number' ? body.refresh_expires_in : 0;
    const refreshable = typeof body.refresh_token === 'string' && refreshLifetimeSeconds > 0;
    return {
      clientId: request.clientId,
      accessToken: body.access_token,
      accessExpiresAt: (expiresAt ?? 0) * 1000,
      ...(typeof extra['email'] === 'string' && {
        email: extra['email'],
        emailVerified: extra['emailVerified'] === true,
      }),
      ...(refreshable
        ? { refreshToken: body.refresh_token as string, refreshExpiresAt: issuedAt + refreshLifetimeSeconds * 1000 }
        : { refreshExpiresAt: 0 }),
    };
  }

  async function save(request: ServerTokenRequest, token: StoredToken): Promise<void> {
    const ttlMs = Math.max(token.accessExpiresAt, token.refreshExpiresAt) - now();
    if (ttlMs > 0) {
      await store.set(tokenKey(request), token, ttlMs);
    }
  }

  /**
   * Waits for whichever replica holds the lock to save its refreshed token. Keycloak rotates refresh tokens, so the
   * loser must not refresh too: it reads the winner's result instead, and both callers get a usable token.
   */
  async function awaitRefreshElsewhere(key: string, staleRefreshToken: string): Promise<StoredToken | undefined> {
    for (let step = 0; step < REFRESH_WAIT_STEPS; step++) {
      await new Promise((resolveWaited) => setTimeout(resolveWaited, REFRESH_WAIT_STEP_MS));
      const stored = await store.get<StoredToken>(key);
      if (!stored) {
        // The holder's refresh was refused and it dropped the token; the caller has to sign in again.
        return undefined;
      }
      // The rotated refresh token is what marks the refresh as landed. Freshness cannot be the test, since the new
      // access token's own lifetime may be shorter than the margin getToken refreshes on.
      if (stored.refreshToken !== staleRefreshToken) {
        return stored;
      }
    }
    return undefined;
  }

  function refresh(request: ServerTokenRequest, refreshToken: string): Promise<StoredToken | undefined> {
    const key = tokenKey(request);
    const inFlight = refreshing.get(key);
    if (inFlight) {
      return inFlight;
    }
    // Guards this process; the store's lock guards the others.
    const refreshing_ = locked(request, refreshToken, key);
    refreshing.set(key, refreshing_);
    return refreshing_;
  }

  async function locked(
    request: ServerTokenRequest,
    refreshToken: string,
    key: string,
  ): Promise<StoredToken | undefined> {
    const lock = await store.acquire(`lock:refresh:${key}`, REFRESH_LOCK_TTL_MS);
    if (!lock) {
      return awaitRefreshElsewhere(key, refreshToken).finally(() => refreshing.delete(key));
    }
    try {
      return await requestRefresh(request, refreshToken, key);
    } finally {
      await lock.release();
    }
  }

  function requestRefresh(
    request: ServerTokenRequest,
    refreshToken: string,
    key: string,
  ): Promise<StoredToken | undefined> {
    const issuedAt = now();
    const refreshed = requestTokens(request.realm, {
      grant_type: 'refresh_token',
      client_id: request.clientId,
      refresh_token: refreshToken,
    })
      .then((body) => toStoredToken(request, body, issuedAt))
      .then(async (token) => {
        await save(request, token);
        return token;
      })
      .catch(async (err) => {
        // Anything else, such as Keycloak being unreachable, keeps the token for the next try.
        if (!(err instanceof SignInFailedError)) {
          throw err;
        }
        await store.delete(key);
        return undefined;
      })
      .finally(() => refreshing.delete(key));
    return refreshed;
  }

  async function takePending(state: string): Promise<PendingSignIn | undefined> {
    const pending = await store.take<PendingSignIn>(pendingKey(state));
    if (pending && (await store.get<string>(pendingForKey(pending))) === state) {
      await store.delete(pendingForKey(pending));
    }
    return pending;
  }

  // Repeated calls reuse the caller's pending sign-in, so they don't add entries.
  async function promptSignIn(request: ServerTokenRequest): Promise<never> {
    let state = await store.get<string>(pendingForKey(request));
    let pending = state === undefined ? undefined : await store.get<PendingSignIn>(pendingKey(state));
    if (!state || !pending?.elicitationId || pending.clientId !== request.clientId) {
      state = randomToken();
      pending = { ...request, elicitationId: randomUUID(), codeVerifier: randomToken() };
      await store.set(pendingKey(state), pending, PENDING_TTL_MS);
      await store.set(pendingForKey(request), state, PENDING_TTL_MS);
    }

    const url = `${publicUrl}/oauth/start?state=${state}`;
    throw new UrlElicitationRequiredError(
      [{ mode: 'url', elicitationId: pending.elicitationId as string, url, message: SIGN_IN_MESSAGE }],
      `Sign-in required. Open ${url} in a browser to sign in to ADSP, then call the tool again.`,
    );
  }

  async function findToken(request: ServerTokenRequest): Promise<ServerToken | undefined> {
    const stored = await store.get<StoredToken>(tokenKey(request));
    if (stored?.clientId === request.clientId) {
      if (stored.accessExpiresAt - ACCESS_TOKEN_MARGIN_MS > now()) {
        return toServerToken(stored);
      }
      if (stored.refreshToken && stored.refreshExpiresAt > now()) {
        const refreshed = await refresh(request, stored.refreshToken);
        if (refreshed) {
          return toServerToken(refreshed);
        }
      }
    }
    return undefined;
  }

  return {
    async getToken(request) {
      return (await findToken(request)) ?? (await promptSignIn(request));
    },

    findToken,

    async forget(callerSub, realm) {
      await store.delete(tokenKey({ callerSub, realm }));
    },

    async beginPageSignIn(request, returnTo) {
      const state = randomToken();
      const pending: PendingSignIn = { ...request, codeVerifier: randomToken(), returnTo };
      await store.set(pendingKey(state), pending, PENDING_TTL_MS);
      return state;
    },

    async authorizationUrl(state) {
      const pending = await store.get<PendingSignIn>(pendingKey(state));
      if (!pending) {
        return undefined;
      }
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: pending.clientId,
        redirect_uri: redirectUri,
        scope: 'openid',
        state,
        code_challenge: challengeFor(pending.codeVerifier),
        code_challenge_method: 'S256',
      });

      return `${endpoint(pending.realm, 'auth')}?${query}`;
    },

    async completeSignIn(state, code) {
      // Taken before the exchange, so a replayed callback finds nothing.
      const pending = await takePending(state);
      if (!pending) {
        throw new SignInLinkExpiredError();
      }
      const issuedAt = now();
      const body = await requestTokens(pending.realm, {
        grant_type: 'authorization_code',
        client_id: pending.clientId,
        code,
        redirect_uri: redirectUri,
        code_verifier: pending.codeVerifier,
      });
      await save(pending, await toStoredToken(pending, body, issuedAt));
      if (pending.elicitationId) {
        onSignedIn?.(pending.callerSub, pending.elicitationId);
      }
      return pending.returnTo;
    },

    async cancelSignIn(state) {
      await takePending(state);
    },
  };
}
