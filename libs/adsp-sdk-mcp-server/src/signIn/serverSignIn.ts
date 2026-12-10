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
// Long enough for the client's retry after the browser sign-in; read once, so the next call prompts again.
const REJECTION_TTL_MS = 5 * 60_000;
// The alias tenant-management-api gives the core realm's broker in every tenant realm.
const CORE_IDENTITY_PROVIDER = 'core';
const TENANT_SERVICE_ID = 'urn:ads:platform:tenant-service';
const TENANT_ADMIN_ROLE = 'tenant-admin';
// Tenant sign-ins outlive the realm's 30-minute SSO Session Idle only as offline sessions.
const OFFLINE_ACCESS_SCOPE = 'offline_access';
// Refreshing never extends a sign-in past this, since offline sessions last up to the realm's 30 days.
const SIGN_IN_MAX_MS = 10 * 60 * 60_000;

export interface TenantIdentity {
  /** The verified email of the caller's core sign-in. A tenant-realm user is another record, so `sub` can't match. */
  email: string;
}

export interface ServerTokenRequest {
  /** From the caller's verified token, never from a request parameter. */
  callerSub: string;
  realm: string;
  clientId: string;
  /** Set for a tenant realm: the token must carry this email and the tenant-admin role. */
  tenant?: TenantIdentity;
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

export type TenantRejection = 'email-mismatch' | 'not-tenant-admin';

/** A tenant sign-in returned a token this server won't keep. Names the realm, never the user. */
export class TenantSignInRejectedError extends SignInFailedError {
  constructor(
    readonly realm: string,
    readonly reason: TenantRejection,
  ) {
    super(
      reason === 'email-mismatch'
        ? `The ${realm} sign-in was for another user than the core sign-in`
        : `The ${realm} sign-in is not a tenant admin`,
    );
  }
}

/** Without a verified core email, a tenant token can't be matched to the caller. */
export class CoreEmailUnverifiedError extends Error {
  constructor() {
    super("The caller's core sign-in has no verified email");
  }
}

/** The core realm is signed in to through the core client, never as a tenant. */
export class NotATenantRealmError extends Error {
  constructor(readonly realm: string) {
    super(`${realm} is not a tenant realm`);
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
  /**
   * Called once the caller's token is stored, or a tenant sign-in was rejected, with the elicitation it answered. Either
   * way the client should retry: it gets the token or the rejection.
   */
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
  /** Set at sign-in and kept through refreshes. Absent on tokens saved before sign-ins were capped. */
  signInExpiresAt?: number;
}

type RefreshGrant = Required<Pick<StoredToken, 'refreshToken' | 'signInExpiresAt'>>;

interface TokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  refresh_expires_in?: unknown;
  scope?: unknown;
}

// Realms never contain ':', so the caller's sub can't make two keys collide.
type CallerRealm = Pick<ServerTokenRequest, 'callerSub' | 'realm'>;
const tokenKey = ({ callerSub, realm }: CallerRealm) => `token:${realm}:${callerSub}`;
const pendingForKey = ({ callerSub, realm }: CallerRealm) => `pending-for:${realm}:${callerSub}`;
const pendingKey = (state: string) => `pending:${state}`;
const rejectedKey = ({ callerSub, realm }: CallerRealm) => `rejected:${realm}:${callerSub}`;

const sameEmail = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();

function assertTenantIdentity(realm: string, tenant: TenantIdentity, extra: Record<string, unknown>): void {
  if (!sameEmail(extra['email'], tenant.email)) {
    throw new TenantSignInRejectedError(realm, 'email-mismatch');
  }
  const resourceAccess = extra['resourceAccess'] as Record<string, string[]> | undefined;
  if (!resourceAccess?.[TENANT_SERVICE_ID]?.includes(TENANT_ADMIN_ROLE)) {
    throw new TenantSignInRejectedError(realm, 'not-tenant-admin');
  }
}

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
  const endpoint = (realm: string, path: 'auth' | 'token' | 'revoke') => {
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

  // Best effort: the token is dropped either way, and Keycloak ends an unused offline session on its own.
  async function revoke(realm: string, { clientId, refreshToken }: StoredToken): Promise<void> {
    if (!refreshToken) {
      return;
    }
    await fetch(endpoint(realm, 'revoke'), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, token: refreshToken, token_type_hint: 'refresh_token' }),
      signal: AbortSignal.timeout(fetchTimeoutMs),
    }).catch(() => undefined);
  }

  async function toStoredToken(
    request: ServerTokenRequest,
    body: TokenResponse,
    issuedAt: number,
    signInExpiresAt: number,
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
    if (request.tenant) {
      assertTenantIdentity(request.realm, request.tenant, extra);
    } else if (extra['sub'] !== request.callerSub) {
      throw new SignInFailedError('Keycloak returned a token for another user');
    }

    const refreshLifetimeSeconds = typeof body.refresh_expires_in === 'number' ? body.refresh_expires_in : 0;
    const offline = typeof body.scope === 'string' && body.scope.split(' ').includes(OFFLINE_ACCESS_SCOPE);
    // Keycloak sends 0 for an offline token when the realm doesn't limit offline sessions.
    const keycloakRefreshExpiresAt =
      refreshLifetimeSeconds > 0 ? issuedAt + refreshLifetimeSeconds * 1000 : offline ? signInExpiresAt : 0;
    const refreshExpiresAt = Math.min(keycloakRefreshExpiresAt, signInExpiresAt);
    const refreshable = typeof body.refresh_token === 'string' && refreshExpiresAt > issuedAt;
    return {
      clientId: request.clientId,
      accessToken: body.access_token,
      accessExpiresAt: (expiresAt ?? 0) * 1000,
      ...(typeof extra['email'] === 'string' && {
        email: extra['email'],
        emailVerified: extra['emailVerified'] === true,
      }),
      ...(refreshable ? { refreshToken: body.refresh_token as string, refreshExpiresAt } : { refreshExpiresAt: 0 }),
      signInExpiresAt,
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

  function refresh(request: ServerTokenRequest, grant: RefreshGrant): Promise<StoredToken | undefined> {
    const key = tokenKey(request);
    const inFlight = refreshing.get(key);
    if (inFlight) {
      return inFlight;
    }
    // Guards this process; the store's lock guards the others.
    const refreshing_ = locked(request, grant, key);
    refreshing.set(key, refreshing_);
    return refreshing_;
  }

  async function locked(
    request: ServerTokenRequest,
    grant: RefreshGrant,
    key: string,
  ): Promise<StoredToken | undefined> {
    const lock = await store.acquire(`lock:refresh:${key}`, REFRESH_LOCK_TTL_MS);
    if (!lock) {
      return awaitRefreshElsewhere(key, grant.refreshToken).finally(() => refreshing.delete(key));
    }
    try {
      return await requestRefresh(request, grant, key);
    } finally {
      await lock.release();
    }
  }

  function requestRefresh(
    request: ServerTokenRequest,
    { refreshToken, signInExpiresAt }: RefreshGrant,
    key: string,
  ): Promise<StoredToken | undefined> {
    const issuedAt = now();
    const refreshed = requestTokens(request.realm, {
      grant_type: 'refresh_token',
      client_id: request.clientId,
      refresh_token: refreshToken,
    })
      .then((body) => toStoredToken(request, body, issuedAt, signInExpiresAt))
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
        if (err instanceof TenantSignInRejectedError) {
          await store.set(rejectedKey(request), err.reason, REJECTION_TTL_MS);
        }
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
    if (
      !state ||
      !pending?.elicitationId ||
      pending.clientId !== request.clientId ||
      pending.tenant?.email !== request.tenant?.email
    ) {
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

  async function throwIfRejected(request: ServerTokenRequest): Promise<void> {
    if (!request.tenant) {
      return;
    }
    const reason = await store.take<TenantRejection>(rejectedKey(request));
    if (reason) {
      throw new TenantSignInRejectedError(request.realm, reason);
    }
  }

  async function findToken(request: ServerTokenRequest): Promise<ServerToken | undefined> {
    const stored = await store.get<StoredToken>(tokenKey(request));
    // A tenant token kept for another core email is not this caller's, even under the same key.
    const sameCaller = !request.tenant || sameEmail(stored?.email, request.tenant.email);
    if (stored?.clientId === request.clientId && sameCaller) {
      if (stored.accessExpiresAt - ACCESS_TOKEN_MARGIN_MS > now()) {
        return toServerToken(stored);
      }
      if (stored.refreshToken && stored.refreshExpiresAt > now()) {
        const { refreshToken, signInExpiresAt = now() + SIGN_IN_MAX_MS } = stored;
        const refreshed = await refresh(request, { refreshToken, signInExpiresAt });
        if (refreshed) {
          return toServerToken(refreshed);
        }
      }
    }
    return undefined;
  }

  return {
    async getToken(request) {
      const token = await findToken(request);
      if (token) {
        return token;
      }
      await throwIfRejected(request);
      return await promptSignIn(request);
    },

    findToken,

    async forget(callerSub, realm) {
      const stored = await store.take<StoredToken>(tokenKey({ callerSub, realm }));
      if (stored) {
        await revoke(realm, stored);
      }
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
        scope: pending.tenant ? `openid ${OFFLINE_ACCESS_SCOPE}` : 'openid',
        state,
        code_challenge: challengeFor(pending.codeVerifier),
        code_challenge_method: 'S256',
        ...(pending.tenant && { kc_idp_hint: CORE_IDENTITY_PROVIDER }),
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
      let token: StoredToken;
      try {
        token = await toStoredToken(pending, body, issuedAt, issuedAt + SIGN_IN_MAX_MS);
      } catch (err) {
        if (err instanceof TenantSignInRejectedError) {
          await store.set(rejectedKey(pending), err.reason, REJECTION_TTL_MS);
          onSignedIn?.(pending.callerSub, pending.elicitationId);
        }
        throw err;
      }
      const replaced = await store.get<StoredToken>(tokenKey(pending));
      await save(pending, token);
      // Otherwise the replaced token's offline session lingers until Keycloak's idle timeout ends it.
      if (replaced && replaced.refreshToken !== token.refreshToken) {
        await revoke(pending.realm, replaced);
      }
      if (pending.tenant) {
        await store.delete(rejectedKey(pending));
      }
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
