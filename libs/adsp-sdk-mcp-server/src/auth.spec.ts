import * as express from 'express';
import type { Server as HttpServer } from 'http';
import type { AddressInfo } from 'net';
import {
  AuthUnavailableError,
  createAuthMiddleware,
  createOfflineAuthMiddleware,
  createProtectedResourceMetadataHandler,
  createTokenVerifier,
  InvalidTokenError,
  OFFLINE_CALLER_SUB,
} from './auth';
import {
  AuthTestKit,
  createAuthTestKit,
  TEST_CORE_REALM,
  TEST_MCP_CLIENT_ID,
  TEST_RESOURCE,
  TEST_SERVER_CLIENT_ID,
} from './fixtures/authTestKit';
import { createMetricsTestKit, MetricsTestKit } from './fixtures/metricsTestKit';
import { createRateLimit } from './guards';
import { installMetrics } from './metrics';

const REALM = '0b4bd0b4-2c4f-4c8f-9e3a-2f6b1c2d3e4f';
const OTHER_REALM = 'other-realm';
const CALLER = { clientId: TEST_MCP_CLIENT_ID, audience: TEST_RESOURCE };

let kit: AuthTestKit;

beforeAll(async () => {
  kit = await createAuthTestKit();
});

afterAll(async () => {
  await kit.close();
});

describe('createTokenVerifier', () => {
  const verifier = () => createTokenVerifier({ accessServiceUrl: kit.accessServiceUrl, fetchTimeoutMs: 500 });

  it('accepts a token signed by the realm, for this server, from the expected client', async () => {
    const token = kit.sign(REALM, { sub: 'user-42', scope: 'openid email' });

    const info = await verifier().verify(REALM, token, CALLER);

    expect(info).toEqual({
      token,
      clientId: TEST_MCP_CLIENT_ID,
      scopes: ['openid', 'email'],
      expiresAt: expect.any(Number),
      extra: { realm: REALM, sub: 'user-42' },
    });
  });

  it.each([
    [true, true],
    [false, false],
    ['true', false],
    [undefined, false],
  ])('passes the email claim on, verified only when email_verified is %p', async (emailVerified, expected) => {
    const token = kit.sign(REALM, { email: 'dev@example.test', email_verified: emailVerified });

    const info = await verifier().verify(REALM, token, CALLER);

    expect(info.extra).toEqual({ realm: REALM, sub: 'user-1', email: 'dev@example.test', emailVerified: expected });
  });

  it("passes each client's string roles on from resource_access, dropping anything else", async () => {
    const token = kit.sign(REALM, {
      resource_access: {
        'urn:ads:platform:tenant-service': { roles: ['tenant-admin', 7] },
        broker: { roles: 'read-token' },
        account: null,
      },
    });

    const info = await verifier().verify(REALM, token, CALLER);

    expect(info.extra?.['resourceAccess']).toEqual({ 'urn:ads:platform:tenant-service': ['tenant-admin'] });
  });

  it('skips the audience check only when no audience is given', async () => {
    const token = kit.sign(REALM, { azp: TEST_SERVER_CLIENT_ID }, { audience: 'urn:ads:platform:tenant-service' });

    await expect(verifier().verify(REALM, token, { clientId: TEST_SERVER_CLIENT_ID })).resolves.toBeDefined();
    await expect(
      verifier().verify(REALM, token, { clientId: TEST_SERVER_CLIENT_ID, audience: TEST_RESOURCE }),
    ).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it.each([
    ['expired', () => kit.sign(REALM, {}, { expiresIn: -120 })],
    ['not yet valid', () => kit.sign(REALM, {}, { notBefore: 300 })],
    ['for another audience', () => kit.sign(REALM, {}, { audience: 'urn:ads:platform:configuration-service' })],
    ['for the old audience URN only', () => kit.sign(REALM, {}, { audience: 'urn:ads:platform:adsp-sdk-mcp-server' })],
    ['from another issuer', () => kit.sign(REALM, {}, { issuer: 'https://evil.example.test/auth/realms/' + REALM })],
    [
      'with an issuer that differs only by a trailing slash',
      () => kit.sign(REALM, {}, { issuer: kit.issuer(REALM) + '/' }),
    ],
    ['from another realm', () => kit.sign(OTHER_REALM)],
    ['without a subject', () => kit.sign(REALM, { sub: undefined })],
    ['unsigned (alg none)', () => kit.forge(REALM, 'none')],
    ['HS256-signed with the public key', () => kit.forge(REALM, 'HS256-with-public-key')],
    ['signed with an unknown key id', () => kit.sign(REALM, {}, { keyid: 'rotated-away' })],
    ['malformed', () => 'not.a.jwt'],
  ])('rejects a token that is %s', async (_description, token) => {
    await expect(verifier().verify(REALM, token(), CALLER)).rejects.toBeInstanceOf(InvalidTokenError);
  });

  it.each([['adsp-cli'], ['adsp-cli-ci'], ['urn:ads:platform:some-service'], [TEST_SERVER_CLIENT_ID], [undefined]])(
    'rejects a token from client %p, even with a valid signature, issuer and audience',
    async (azp) => {
      await expect(verifier().verify(REALM, kit.sign(REALM, { azp }), CALLER)).rejects.toBeInstanceOf(
        InvalidTokenError,
      );
    },
  );

  it('rejects an issuer mismatch without fetching any keys', async () => {
    const realm = 'no-fetch-realm';
    const before = kit.fetchCount(realm);

    await expect(verifier().verify(realm, kit.sign(OTHER_REALM), CALLER)).rejects.toBeInstanceOf(InvalidTokenError);

    expect(kit.fetchCount(realm)).toBe(before);
  });

  it('caches keys, fetching them once for repeated tokens', async () => {
    const realm = 'cache-realm';
    const v = verifier();

    await v.verify(realm, kit.sign(realm), CALLER);
    await v.verify(realm, kit.sign(realm), CALLER);

    expect(kit.fetchCount(realm)).toBe(1);
  });

  it.each([
    ['missing', 'missing-realm'],
    ['down', 'down-realm'],
    ['hang', 'hang-realm'],
  ] as const)('reports keys as unavailable, with Retry-After, when the realm is %s', async (mode, realm) => {
    kit.setMode(realm, mode);
    const started = Date.now();

    const failure = await verifier()
      .verify(realm, kit.sign(realm), CALLER)
      .catch((err) => err);

    expect(failure).toBeInstanceOf(AuthUnavailableError);
    expect((failure as AuthUnavailableError).retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('remembers a failing realm instead of fetching again on every request', async () => {
    const realm = 'flaky-realm';
    kit.setMode(realm, 'down');
    const v = verifier();

    await v.verify(realm, kit.sign(realm), CALLER).catch(() => undefined);
    await v.verify(realm, kit.sign(realm), CALLER).catch(() => undefined);

    expect(kit.fetchCount(realm)).toBe(1);
  });

  it('caps key fetches across all realms, so made-up realm names cost bounded traffic', async () => {
    const v = createTokenVerifier({
      accessServiceUrl: kit.accessServiceUrl,
      maxFetchesPerMinute: 3,
      fetchTimeoutMs: 500,
    });
    const before = kit.fetchCount();
    const outcomes: unknown[] = [];

    for (let i = 0; i < 6; i++) {
      const realm = `random-${i}`;
      outcomes.push(await v.verify(realm, kit.sign(realm), CALLER).catch((err) => err));
    }

    expect(kit.fetchCount() - before).toBe(3);
    expect(outcomes.slice(3).every((outcome) => outcome instanceof AuthUnavailableError)).toBe(true);
  });

  it('keeps a bounded number of realms in memory', async () => {
    const v = createTokenVerifier({ accessServiceUrl: kit.accessServiceUrl, maxRealms: 2, fetchTimeoutMs: 500 });
    for (const realm of ['lru-a', 'lru-b', 'lru-c']) {
      await v.verify(realm, kit.sign(realm), CALLER);
    }

    await v.verify('lru-a', kit.sign('lru-a'), CALLER);

    expect(kit.fetchCount('lru-a')).toBe(2);
  });

  it('keeps verifying a known realm while made-up realms use up the fetch budget', async () => {
    const v = createTokenVerifier({
      accessServiceUrl: kit.accessServiceUrl,
      maxRealms: 2,
      maxFetchesPerMinute: 3,
      fetchTimeoutMs: 500,
    });
    await v.verify('evict-known', kit.sign('evict-known'), CALLER);

    for (let i = 0; i < 6; i++) {
      kit.setMode(`evict-made-up-${i}`, 'missing');
      await v.verify(`evict-made-up-${i}`, kit.sign(`evict-made-up-${i}`), CALLER).catch(() => undefined);
    }

    await expect(v.verify('evict-known', kit.sign('evict-known'), CALLER)).resolves.toMatchObject({
      extra: { realm: 'evict-known' },
    });
  });

  it('rejects unknown key ids on a known realm without refetching, so they cannot use up the budget', async () => {
    const v = createTokenVerifier({
      accessServiceUrl: kit.accessServiceUrl,
      maxFetchesPerMinute: 3,
      fetchTimeoutMs: 500,
    });
    await v.verify('kid-known', kit.sign('kid-known'), CALLER);

    for (let i = 0; i < 5; i++) {
      await expect(
        v.verify('kid-known', kit.sign('kid-known', {}, { keyid: `random-${i}` }), CALLER),
      ).rejects.toBeInstanceOf(InvalidTokenError);
    }

    expect(kit.fetchCount('kid-known')).toBe(1);
    await expect(v.verify('kid-other', kit.sign('kid-other'), CALLER)).resolves.toMatchObject({
      extra: { realm: 'kid-other' },
    });
  });

  it('refetches for an unknown key id once the refetch interval has passed, so rotated keys are picked up', async () => {
    const v = createTokenVerifier({ accessServiceUrl: kit.accessServiceUrl, refetchMinMs: 20, fetchTimeoutMs: 500 });
    await v.verify('rotate-realm', kit.sign('rotate-realm'), CALLER);
    await new Promise((resolveTick) => setTimeout(resolveTick, 40));

    await v
      .verify('rotate-realm', kit.sign('rotate-realm', {}, { keyid: 'rotated-in' }), CALLER)
      .catch(() => undefined);

    expect(kit.fetchCount('rotate-realm')).toBe(2);
  });

  it('keeps using the last good keys when a refresh fails', async () => {
    const v = createTokenVerifier({ accessServiceUrl: kit.accessServiceUrl, keyCacheMs: 20, fetchTimeoutMs: 500 });
    await v.verify('stale-realm', kit.sign('stale-realm'), CALLER);
    await new Promise((resolveTick) => setTimeout(resolveTick, 40));
    kit.setMode('stale-realm', 'down');

    await expect(v.verify('stale-realm', kit.sign('stale-realm'), CALLER)).resolves.toMatchObject({
      extra: { realm: 'stale-realm' },
    });
    await expect(v.verify('stale-realm', kit.sign('stale-realm'), CALLER)).resolves.toBeDefined();

    expect(kit.fetchCount('stale-realm')).toBe(2);
  });

  it('shares one fetch between concurrent first requests for a realm', async () => {
    const v = verifier();

    await Promise.all(Array.from({ length: 5 }, () => v.verify('burst-realm', kit.sign('burst-realm'), CALLER)));

    expect(kit.fetchCount('burst-realm')).toBe(1);
  });
});

describe('auth middleware and metadata', () => {
  const METADATA_URL = 'https://mcp.example.test/.well-known/oauth-protected-resource/mcp';
  let server: HttpServer;
  let base: string;
  let metrics: MetricsTestKit;
  let uninstall: () => void;
  let consoleSpies: jest.SpyInstance[];

  beforeAll(async () => {
    const app = express();
    const verifier = createTokenVerifier({ accessServiceUrl: kit.accessServiceUrl, fetchTimeoutMs: 500 });
    // Same order as the HTTP app: the rate limit runs before sign-in. The limit is never reached here.
    const mount = (path: string, realm: string) =>
      app.post(
        path,
        createRateLimit(10_000),
        createAuthMiddleware({ verifier, realm, resourceMetadataUrl: METADATA_URL, verifyOptions: CALLER }),
        (req, res) => {
          res.json({ auth: (req as express.Request & { auth?: unknown }).auth });
        },
      );
    mount('/mcp', TEST_CORE_REALM);
    // Separate realms, so marking their keys unavailable can't affect the other tests.
    mount('/mcp-keys-down', 'middleware-down');
    mount('/mcp-log-down', 'log-down');
    app.get(
      '/.well-known/oauth-protected-resource/mcp',
      createProtectedResourceMetadataHandler({
        resource: TEST_RESOURCE,
        authorizationServer: kit.issuer(TEST_CORE_REALM),
      }),
    );
    server = await new Promise<HttpServer>((resolveListening) => {
      const listening = app.listen(0, '127.0.0.1', () => resolveListening(listening));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolveClosed) => server.close(() => resolveClosed(undefined)));
  });

  beforeEach(() => {
    metrics = createMetricsTestKit();
    ({ uninstall } = installMetrics(metrics.provider));
    consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
  });

  afterEach(async () => {
    consoleSpies.forEach((spy) => spy.mockRestore());
    uninstall();
    await metrics.shutdown();
  });

  const post = (token?: string, path = '/mcp') =>
    fetch(`${base}${path}`, { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {} });

  async function rejectionReasons() {
    await metrics.collect();
    return metrics.points('mcp.requests.rejected').map((point) => [point.attributes['reason'], point.value]);
  }

  it('answers a request without a token with 401 and the metadata URL', async () => {
    const response = await post();

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${METADATA_URL}"`);
    expect(await response.json()).toEqual({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Sign-in required' },
      id: null,
    });
  });

  it('answers an invalid token with 401 invalid_token, and counts it', async () => {
    const response = await post(kit.sign(OTHER_REALM));

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(
      `Bearer error="invalid_token", resource_metadata="${METADATA_URL}"`,
    );
    expect(await rejectionReasons()).toEqual([['auth', 1]]);
  });

  it.each([
    ['a tenant-realm token', () => kit.sign(REALM)],
    ['a core token from adsp-cli', () => kit.sign(TEST_CORE_REALM, { azp: 'adsp-cli' })],
    [
      'a core token without the /mcp audience',
      () => kit.sign(TEST_CORE_REALM, {}, { audience: 'urn:ads:platform:adsp-sdk-mcp-server' }),
    ],
  ])('rejects %s with 401', async (_description, token) => {
    const response = await post(token());

    expect(response.status).toBe(401);
  });

  it('passes a valid core-realm token on as req.auth', async () => {
    const token = kit.sign(TEST_CORE_REALM);

    const response = await post(token);

    expect(response.status).toBe(200);
    expect((await response.json()).auth).toMatchObject({
      token,
      clientId: TEST_MCP_CLIENT_ID,
      extra: { realm: TEST_CORE_REALM, sub: 'user-1' },
    });
  });

  it.each(['bearer', 'BEARER'])('accepts the %s scheme, which RFC 7235 makes case-insensitive', async (scheme) => {
    const response = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { authorization: `${scheme} ${kit.sign(TEST_CORE_REALM)}` },
    });

    expect(response.status).toBe(200);
  });

  it('answers 503 with Retry-After when the realm keys cannot be fetched, and counts it', async () => {
    kit.setMode('middleware-down', 'down');

    const response = await post(kit.sign('middleware-down'), '/mcp-keys-down');

    expect(response.status).toBe(503);
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(await rejectionReasons()).toEqual([['auth_unavailable', 1]]);
  });

  it('never logs the token', async () => {
    const token = kit.sign(OTHER_REALM);

    await post(token);
    kit.setMode('log-down', 'down');
    await post(kit.sign('log-down'), '/mcp-log-down');

    const logged = consoleSpies.flatMap((spy) => spy.mock.calls.flat().map(String)).join('\n');
    expect(logged).not.toContain(token.split('.')[1]);
  });

  it('serves protected-resource metadata naming the core realm as the only authorization server', async () => {
    const response = await fetch(`${base}/.well-known/oauth-protected-resource/mcp`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      resource: TEST_RESOURCE,
      authorization_servers: [kit.issuer(TEST_CORE_REALM)],
      scopes_supported: ['openid'],
      bearer_methods_supported: ['header'],
      resource_name: 'ADSP SDK MCP server',
    });
  });
});

describe('createOfflineAuthMiddleware', () => {
  it('sets the fixed local caller without reading the Authorization header', () => {
    const req = { headers: { authorization: 'Bearer ignored' } } as express.Request & { auth?: unknown };
    const next = jest.fn();

    createOfflineAuthMiddleware({ realm: TEST_CORE_REALM, clientId: TEST_MCP_CLIENT_ID })(
      req,
      {} as express.Response,
      next,
    );

    expect(req.auth).toEqual({
      token: '',
      clientId: TEST_MCP_CLIENT_ID,
      scopes: [],
      extra: { realm: TEST_CORE_REALM, sub: OFFLINE_CALLER_SUB },
    });
    expect(next).toHaveBeenCalledWith();
  });
});
