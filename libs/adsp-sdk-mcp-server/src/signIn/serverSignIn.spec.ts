import { UrlElicitationRequiredError } from '@modelcontextprotocol/sdk/types.js';
import { createTokenVerifier } from '../auth';
import {
  AuthTestKit,
  createAuthTestKit,
  IssuedCodeOptions,
  TEST_CORE_REALM,
  TEST_PUBLIC_URL,
  TEST_SERVER_CLIENT_ID,
  TEST_TENANT_CLIENT_ID,
} from '../fixtures/authTestKit';
import {
  createServerSignIn,
  ServerSignIn,
  ServerSignInOptions,
  ServerTokenRequest,
  SignInFailedError,
  SignInLinkExpiredError,
  TenantSignInRejectedError,
} from './serverSignIn';
import { createMemorySignInStore, SignInStore } from './store';

const USER_X: ServerTokenRequest = { callerSub: 'user-1', realm: TEST_CORE_REALM, clientId: TEST_SERVER_CLIENT_ID };
const USER_Y: ServerTokenRequest = { ...USER_X, callerSub: 'user-2' };

let kit: AuthTestKit;

beforeAll(async () => {
  kit = await createAuthTestKit();
});

afterAll(() => kit.close());

afterEach(() => kit.setTokenMode('ok'));

function createSignIn(options: Partial<ServerSignInOptions> = {}): ServerSignIn {
  return createServerSignIn({
    accessServiceUrl: kit.accessServiceUrl,
    publicUrl: TEST_PUBLIC_URL,
    verifier: createTokenVerifier({ accessServiceUrl: kit.accessServiceUrl }),
    ...options,
  });
}

async function promptFor(signIn: ServerSignIn, request: ServerTokenRequest) {
  const failure = await signIn.getToken(request).catch((err) => err);
  expect(failure).toBeInstanceOf(UrlElicitationRequiredError);
  const elicitations = (failure as UrlElicitationRequiredError).elicitations;
  const state = new URL(elicitations[0].url).searchParams.get('state') as string;
  return { failure: failure as UrlElicitationRequiredError, elicitations, state };
}

async function challengeFor(signIn: ServerSignIn, state: string): Promise<string> {
  const url = (await signIn.authorizationUrl(state)) as string;
  return new URL(url).searchParams.get('code_challenge') as string;
}

async function signInAs(signIn: ServerSignIn, request: ServerTokenRequest, options?: IssuedCodeOptions): Promise<void> {
  const { state } = await promptFor(signIn, request);
  await signIn.completeSignIn(state, kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state), options));
}

const lastGrantTypes = (since: number) =>
  kit
    .tokenRequests()
    .slice(since)
    .map((form) => form.get('grant_type'));

/** Wraps a store so every operation resolves on a later tick, the way a networked store such as Redis does. */
function deferred(inner: SignInStore): SignInStore {
  const later = <T>(produce: () => Promise<T>): Promise<T> =>
    new Promise((resolve) => setImmediate(() => resolve(produce())));
  return {
    get: (key) => later(() => inner.get(key)),
    set: (key, value, ttlMs) => later(() => inner.set(key, value, ttlMs)),
    delete: (key) => later(() => inner.delete(key)),
    take: (key) => later(() => inner.take(key)),
    acquire: (key, ttlMs) => later(() => inner.acquire(key, ttlMs)),
  };
}

describe('createServerSignIn', () => {
  it('asks a caller without a token to sign in, with one URL elicitation whose link is also in the message', async () => {
    const { failure, elicitations, state } = await promptFor(createSignIn(), USER_X);

    expect(failure.code).toBe(-32042);
    expect(elicitations).toEqual([
      {
        mode: 'url',
        elicitationId: expect.any(String),
        url: `${TEST_PUBLIC_URL}/oauth/start?state=${state}`,
        message: expect.any(String),
      },
    ]);
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(failure.message).toContain(elicitations[0].url);
  });

  it('signs a caller in through a store whose operations resolve on a later tick', async () => {
    const signIn = createSignIn({ store: deferred(createMemorySignInStore()) });

    await signInAs(signIn, USER_X);

    await expect(signIn.getToken(USER_X)).resolves.toMatchObject({ accessToken: expect.any(String) });
  });

  it('reuses the pending sign-in when the caller calls again', async () => {
    const signIn = createSignIn();

    const first = await promptFor(signIn, USER_X);
    const second = await promptFor(signIn, USER_X);

    expect(second.elicitations).toEqual(first.elicitations);
  });

  it("sends the browser to the realm with PKCE S256 and this server's callback", async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);

    const url = new URL((await signIn.authorizationUrl(state)) as string);

    expect(`${url.origin}${url.pathname}`).toBe(`${kit.issuer(TEST_CORE_REALM)}/protocol/openid-connect/auth`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: TEST_SERVER_CLIENT_ID,
      redirect_uri: `${TEST_PUBLIC_URL}/oauth/callback`,
      scope: 'openid',
      state,
      code_challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      code_challenge_method: 'S256',
    });
  });

  it('keeps the token after sign-in and returns it with the email', async () => {
    const signIn = createSignIn();
    const before = kit.tokenRequests().length;

    await signInAs(signIn, USER_X);
    const token = await signIn.getToken(USER_X);

    expect(token).toEqual({ accessToken: expect.any(String), email: 'user-1@example.test', emailVerified: true });
    const [exchange] = kit.tokenRequests().slice(before);
    expect(exchange.get('redirect_uri')).toBe(`${TEST_PUBLIC_URL}/oauth/callback`);
    expect(exchange.get('client_id')).toBe(TEST_SERVER_CLIENT_ID);
  });

  it('says when the email on the token is not verified', async () => {
    const signIn = createSignIn();

    await signInAs(signIn, USER_X, { claims: { email_verified: false } });

    expect(await signIn.getToken(USER_X)).toMatchObject({ email: 'user-1@example.test', emailVerified: false });
  });

  it('reports a completed sign-in with the caller and the elicitation it answered', async () => {
    const onSignedIn = jest.fn();
    const signIn = createSignIn({ onSignedIn });
    const { elicitations, state } = await promptFor(signIn, USER_X);

    await signIn.completeSignIn(state, kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state)));

    expect(onSignedIn.mock.calls).toEqual([[USER_X.callerSub, elicitations[0].elicitationId]]);
  });

  it('reports nothing when the sign-in fails', async () => {
    const onSignedIn = jest.fn();
    const signIn = createSignIn({ onSignedIn });
    const { state } = await promptFor(signIn, USER_X);
    const code = kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state), { claims: { sub: 'user-2' } });

    await expect(signIn.completeSignIn(state, code)).rejects.toBeInstanceOf(SignInFailedError);
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('uses each state once', async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);
    const code = kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state));
    await signIn.completeSignIn(state, code);

    await expect(signIn.completeSignIn(state, code)).rejects.toBeInstanceOf(SignInLinkExpiredError);
    await expect(signIn.authorizationUrl(state)).resolves.toBeUndefined();
  });

  it('expires a pending sign-in after 10 minutes', async () => {
    let now = Date.now();
    const clock = () => now;
    const signIn = createSignIn({ store: createMemorySignInStore({ now: clock }), now: clock });
    const { state } = await promptFor(signIn, USER_X);
    const code = kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state));

    now += 10 * 60_000;

    await expect(signIn.authorizationUrl(state)).resolves.toBeUndefined();
    await expect(signIn.completeSignIn(state, code)).rejects.toBeInstanceOf(SignInLinkExpiredError);
    expect((await promptFor(signIn, USER_X)).state).not.toBe(state);
  });

  it.each([
    ['for another user', { sub: 'user-2' }],
    ['from another client', { azp: 'adsp-cli' }],
  ])('refuses a returned token %s and keeps asking the caller to sign in', async (_description, claims) => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);
    const code = kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state), { claims });

    await expect(signIn.completeSignIn(state, code)).rejects.toBeInstanceOf(SignInFailedError);
    await promptFor(signIn, USER_X);
  });

  it("refuses a code exchanged without the pending sign-in's verifier", async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);

    await expect(
      signIn.completeSignIn(state, kit.issueCode(TEST_CORE_REALM, 'another-challenge')),
    ).rejects.toBeInstanceOf(SignInFailedError);
  });

  it("never gives one caller's token to another", async () => {
    const signIn = createSignIn();
    await signInAs(signIn, USER_X);

    await promptFor(signIn, USER_Y);
  });

  it('refreshes a token about to expire once, however many calls need it', async () => {
    const signIn = createSignIn();
    await signInAs(signIn, USER_X, { accessExpiresIn: 10 });
    const before = kit.tokenRequests().length;

    const tokens = await Promise.all([signIn.getToken(USER_X), signIn.getToken(USER_X), signIn.getToken(USER_X)]);

    expect(new Set(tokens.map(({ accessToken }) => accessToken)).size).toBe(1);
    expect(lastGrantTypes(before)).toEqual(['refresh_token']);
  });

  it('refreshes once across replicas, so a rotated refresh token cannot sign the caller out', async () => {
    // One store, two ServerSignIn instances: the shape of two pods behind the router.
    const store = deferred(createMemorySignInStore());
    const podA = createSignIn({ store });
    const podB = createSignIn({ store });
    await signInAs(podA, USER_X, { accessExpiresIn: 10 });
    const before = kit.tokenRequests().length;

    const tokens = await Promise.all([podA.getToken(USER_X), podB.getToken(USER_X)]);

    expect(lastGrantTypes(before)).toEqual(['refresh_token']);
    expect(tokens.map(({ accessToken }) => typeof accessToken)).toEqual(['string', 'string']);
  });

  it('asks the caller to sign in again when the refresh is refused', async () => {
    const signIn = createSignIn();
    await signInAs(signIn, USER_X, { accessExpiresIn: 10 });
    kit.setTokenMode('down');

    await promptFor(signIn, USER_X);
    kit.setTokenMode('ok');
    const before = kit.tokenRequests().length;
    await promptFor(signIn, USER_X);

    expect(kit.tokenRequests().length).toBe(before);
  });

  describe('findToken', () => {
    it('returns the kept token, as getToken does', async () => {
      const signIn = createSignIn();
      await signInAs(signIn, USER_X);

      await expect(signIn.findToken(USER_X)).resolves.toEqual(await signIn.getToken(USER_X));
    });

    it('returns nothing, and starts no sign-in, for a caller without a token', async () => {
      const store = createMemorySignInStore();
      const set = jest.spyOn(store, 'set');
      const signIn = createSignIn({ store });

      await expect(signIn.findToken(USER_X)).resolves.toBeUndefined();

      expect(set).not.toHaveBeenCalled();
    });
  });

  it('asks the caller to sign in again once the token is forgotten, and revokes its refresh token', async () => {
    const signIn = createSignIn();
    await signInAs(signIn, USER_X);
    const before = kit.revokeRequests().length;

    await signIn.forget(USER_X.callerSub, USER_X.realm);

    await promptFor(signIn, USER_X);
    const [revoked] = kit.revokeRequests().slice(before);
    expect(revoked.get('client_id')).toBe(TEST_SERVER_CLIENT_ID);
    expect(revoked.get('token_type_hint')).toBe('refresh_token');
  });

  it('forgets the token even when Keycloak refuses the revocation', async () => {
    const signIn = createSignIn();
    await signInAs(signIn, USER_X);
    const fetchSpy = jest.spyOn(global, 'fetch').mockRejectedValueOnce(new Error('connection refused'));

    try {
      await signIn.forget(USER_X.callerSub, USER_X.realm);
    } finally {
      fetchSpy.mockRestore();
    }

    await promptFor(signIn, USER_X);
  });

  it('drops a refresh token Keycloak gives no lifetime when it is not an offline token', async () => {
    const signIn = createSignIn();
    await signInAs(signIn, USER_X, { accessExpiresIn: 10, refreshExpiresIn: 0 });
    const before = kit.tokenRequests().length;

    await promptFor(signIn, USER_X);

    expect(kit.tokenRequests().length).toBe(before);
  });

  it('stops refreshing 10 hours after sign-in, however long Keycloak would allow', async () => {
    let now = Date.now();
    const clock = () => now;
    const signIn = createSignIn({ store: createMemorySignInStore({ now: clock }), now: clock });
    await signInAs(signIn, USER_X, { accessExpiresIn: 10, refreshExpiresIn: 30 * 24 * 60 * 60 });

    now += 10 * 60 * 60_000;
    const before = kit.tokenRequests().length;

    await promptFor(signIn, USER_X);
    expect(kit.tokenRequests().length).toBe(before);
  });

  it('keeps refreshing a token saved before sign-ins were capped', async () => {
    let now = Date.now();
    const clock = () => now;
    const store = createMemorySignInStore({ now: clock });
    const signIn = createSignIn({ store, now: clock });
    await signInAs(signIn, USER_X, { accessExpiresIn: 10 });
    // Rewrites the stored token the way an earlier release saved it.
    const key = `token:${USER_X.realm}:${USER_X.callerSub}`;
    const legacy = { ...(await store.get<Record<string, unknown>>(key)) };
    delete legacy.signInExpiresAt;
    await store.set(key, legacy, 30 * 60_000);
    const before = kit.tokenRequests().length;

    now += 60_000;
    await signIn.getToken(USER_X);
    now += 60_000;
    await signIn.getToken(USER_X);

    expect(lastGrantTypes(before)).toEqual(['refresh_token', 'refresh_token']);
  });

  describe('a sign-in for a page on this server', () => {
    const TARGET = { page: 'tenant-confirmation', id: 'confirmation-1' } as const;

    it('hands back the page it was started for, keeps the token, and reports no tool sign-in', async () => {
      const onSignedIn = jest.fn();
      const signIn = createSignIn({ onSignedIn });
      const state = await signIn.beginPageSignIn(USER_X, TARGET);

      const returnTo = await signIn.completeSignIn(
        state,
        kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state)),
      );

      expect(returnTo).toEqual(TARGET);
      expect(onSignedIn).not.toHaveBeenCalled();
      await expect(signIn.getToken(USER_X)).resolves.toMatchObject({ accessToken: expect.any(String) });
    });

    it("revokes the caller's previous refresh token once the new sign-in is kept", async () => {
      const store = createMemorySignInStore();
      const signIn = createSignIn({ store });
      const key = `token:${USER_X.realm}:${USER_X.callerSub}`;
      await signInAs(signIn, USER_X);
      const previous = (await store.get<{ refreshToken: string }>(key))?.refreshToken;
      const before = kit.revokeRequests().length;

      const state = await signIn.beginPageSignIn(USER_X, TARGET);
      await signIn.completeSignIn(state, kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state)));

      const current = (await store.get<{ refreshToken: string }>(key))?.refreshToken;
      expect(current).not.toBe(previous);
      expect(
        kit
          .revokeRequests()
          .slice(before)
          .map((form) => form.get('token')),
      ).toEqual([previous]);
    });

    it("keeps the caller's token when the new sign-in is refused", async () => {
      const signIn = createSignIn();
      await signInAs(signIn, USER_X);
      const before = kit.revokeRequests().length;
      const state = await signIn.beginPageSignIn(USER_X, TARGET);
      const code = kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state), { claims: { sub: 'user-2' } });

      await expect(signIn.completeSignIn(state, code)).rejects.toBeInstanceOf(SignInFailedError);

      expect(kit.revokeRequests().length).toBe(before);
      await expect(signIn.getToken(USER_X)).resolves.toMatchObject({ accessToken: expect.any(String) });
    });

    it('refuses a token for another user', async () => {
      const signIn = createSignIn();
      const state = await signIn.beginPageSignIn(USER_X, TARGET);
      const code = kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state), { claims: { sub: 'user-2' } });

      await expect(signIn.completeSignIn(state, code)).rejects.toBeInstanceOf(SignInFailedError);
    });

    it("leaves the caller's pending tool sign-in alone", async () => {
      const signIn = createSignIn();
      const tool = await promptFor(signIn, USER_X);

      await signIn.beginPageSignIn(USER_X, TARGET);

      expect((await promptFor(signIn, USER_X)).state).toBe(tool.state);
    });

    it('hands back nothing for a tool sign-in', async () => {
      const signIn = createSignIn();
      const { state } = await promptFor(signIn, USER_X);

      await expect(
        signIn.completeSignIn(state, kit.issueCode(TEST_CORE_REALM, await challengeFor(signIn, state))),
      ).resolves.toBeUndefined();
    });
  });

  it('ends a cancelled sign-in', async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);

    await signIn.cancelSignIn(state);

    await expect(signIn.authorizationUrl(state)).resolves.toBeUndefined();
  });
});

describe('createServerSignIn for a tenant realm', () => {
  const TENANT_A = 'tenant-a';
  const TENANT_ADMIN = { 'urn:ads:platform:tenant-service': { roles: ['tenant-admin'] } };
  // The tenant-realm user is another record than the core one, so its sub differs.
  const ADMIN_CLAIMS = { sub: 'tenant-user-9', email: 'User-1@Example.test', resource_access: TENANT_ADMIN };
  const X_IN_A: ServerTokenRequest = {
    callerSub: 'user-1',
    realm: TENANT_A,
    clientId: TEST_TENANT_CLIENT_ID,
    tenant: { email: 'user-1@example.test' },
  };

  async function completeTenantSignIn(signIn: ServerSignIn, request: ServerTokenRequest, options: IssuedCodeOptions) {
    const { state, elicitations } = await promptFor(signIn, request);
    const code = kit.issueCode(request.realm, await challengeFor(signIn, state), options);
    return { state, elicitations, completed: signIn.completeSignIn(state, code) };
  }

  it("sends the browser to the tenant realm's client through the core identity provider", async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, X_IN_A);

    const url = new URL((await signIn.authorizationUrl(state)) as string);

    expect(`${url.origin}${url.pathname}`).toBe(`${kit.issuer(TENANT_A)}/protocol/openid-connect/auth`);
    expect(url.searchParams.get('client_id')).toBe(TEST_TENANT_CLIENT_ID);
    expect(url.searchParams.get('kc_idp_hint')).toBe('core');
  });

  it('asks the tenant realm for an offline token, so the sign-in outlives SSO Session Idle', async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, X_IN_A);

    const url = new URL((await signIn.authorizationUrl(state)) as string);

    expect(url.searchParams.get('scope')).toBe('openid offline_access');
  });

  describe('with an offline token Keycloak gives no lifetime', () => {
    const OFFLINE: IssuedCodeOptions = {
      claims: ADMIN_CLAIMS,
      accessExpiresIn: 10,
      refreshExpiresIn: 0,
      scope: 'openid offline_access',
    };

    it('keeps refreshing it until 10 hours after sign-in, and no longer', async () => {
      let now = Date.now();
      const clock = () => now;
      const signIn = createSignIn({ store: createMemorySignInStore({ now: clock }), now: clock });
      const { completed } = await completeTenantSignIn(signIn, X_IN_A, OFFLINE);
      await completed;

      now += 9 * 60 * 60_000;
      const beforeRefresh = kit.tokenRequests().length;
      await expect(signIn.getToken(X_IN_A)).resolves.toMatchObject({ accessToken: expect.any(String) });
      expect(lastGrantTypes(beforeRefresh)).toEqual(['refresh_token']);

      now += 60 * 60_000;
      const atLimit = kit.tokenRequests().length;
      await promptFor(signIn, X_IN_A);
      expect(kit.tokenRequests().length).toBe(atLimit);
    });

    it('revokes it when the token is forgotten, ending the offline session', async () => {
      const signIn = createSignIn();
      const { completed } = await completeTenantSignIn(signIn, X_IN_A, { ...OFFLINE, accessExpiresIn: 300 });
      await completed;
      const before = kit.revokeRequests().length;

      await signIn.forget(X_IN_A.callerSub, X_IN_A.realm);

      expect(
        kit
          .revokeRequests()
          .slice(before)
          .map((form) => form.get('client_id')),
      ).toEqual([TEST_TENANT_CLIENT_ID]);
      await promptFor(signIn, X_IN_A);
    });
  });

  it('never hints an identity provider for the core realm', async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, USER_X);

    expect(new URL((await signIn.authorizationUrl(state)) as string).searchParams.has('kc_idp_hint')).toBe(false);
  });

  it("keeps a tenant admin's token whose email matches the core sign-in, ignoring case and sub", async () => {
    const signIn = createSignIn();
    const { completed } = await completeTenantSignIn(signIn, X_IN_A, { claims: ADMIN_CLAIMS });
    await completed;

    await expect(signIn.getToken(X_IN_A)).resolves.toMatchObject({ accessToken: expect.any(String) });
  });

  it.each([
    ['another email', { ...ADMIN_CLAIMS, email: 'someone@example.test' }, 'email-mismatch'],
    ['no email', { ...ADMIN_CLAIMS, email: undefined }, 'email-mismatch'],
    [
      'no tenant-admin role',
      { ...ADMIN_CLAIMS, resource_access: { broker: { roles: ['read-token'] } } },
      'not-tenant-admin',
    ],
    ['no resource_access', { ...ADMIN_CLAIMS, resource_access: undefined }, 'not-tenant-admin'],
  ] as const)(
    'rejects a token with %s, stores nothing, and answers the retry once with the rejection',
    async (_description, claims, reason) => {
      const onSignedIn = jest.fn();
      const signIn = createSignIn({ onSignedIn });
      const { completed, elicitations } = await completeTenantSignIn(signIn, X_IN_A, { claims });

      await expect(completed).rejects.toMatchObject({ realm: TENANT_A, reason });
      expect(onSignedIn.mock.calls).toEqual([[X_IN_A.callerSub, elicitations[0].elicitationId]]);
      const retried = await signIn.getToken(X_IN_A).catch((err) => err);
      expect(retried).toBeInstanceOf(TenantSignInRejectedError);
      expect((retried as Error).message).not.toContain('@');
      await promptFor(signIn, X_IN_A);
    },
  );

  it('refuses a token from another client without recording a tenant rejection', async () => {
    const signIn = createSignIn();
    const { completed } = await completeTenantSignIn(signIn, X_IN_A, {
      claims: { ...ADMIN_CLAIMS, azp: 'urn:ads:platform:tenant-admin-app' },
    });

    const failure = await completed.catch((err) => err);
    expect(failure).toBeInstanceOf(SignInFailedError);
    expect(failure).not.toBeInstanceOf(TenantSignInRejectedError);
    await promptFor(signIn, X_IN_A);
  });

  it("refuses a code from another realm than the state's", async () => {
    const signIn = createSignIn();
    const { state } = await promptFor(signIn, X_IN_A);
    const code = kit.issueCode('tenant-b', await challengeFor(signIn, state), { claims: ADMIN_CLAIMS });

    await expect(signIn.completeSignIn(state, code)).rejects.toBeInstanceOf(SignInFailedError);
  });

  it('never uses a token for (X, A) for tenant B, for user Y, or for another core email', async () => {
    const signIn = createSignIn();
    const { completed } = await completeTenantSignIn(signIn, X_IN_A, { claims: ADMIN_CLAIMS });
    await completed;

    await promptFor(signIn, { ...X_IN_A, realm: 'tenant-b' });
    await promptFor(signIn, { ...X_IN_A, callerSub: 'user-2' });
    await promptFor(signIn, { ...X_IN_A, tenant: { email: 'other@example.test' } });
  });

  it('keeps the core token apart from the tenant token', async () => {
    const signIn = createSignIn();
    const { completed } = await completeTenantSignIn(signIn, X_IN_A, { claims: ADMIN_CLAIMS });
    await completed;

    await promptFor(signIn, USER_X);
  });

  it('drops the token and answers with the rejection when a refresh loses tenant-admin', async () => {
    const signIn = createSignIn();
    const { completed } = await completeTenantSignIn(signIn, X_IN_A, {
      claims: ADMIN_CLAIMS,
      refreshClaims: { ...ADMIN_CLAIMS, resource_access: {} },
      accessExpiresIn: 10,
    });
    await completed;

    await expect(signIn.getToken(X_IN_A)).rejects.toMatchObject({ reason: 'not-tenant-admin' });
    await promptFor(signIn, X_IN_A);
  });

  it('starts a new pending sign-in when the core email changes', async () => {
    const signIn = createSignIn();

    const first = await promptFor(signIn, X_IN_A);
    const second = await promptFor(signIn, { ...X_IN_A, tenant: { email: 'renamed@example.test' } });

    expect(second.state).not.toBe(first.state);
  });
});
