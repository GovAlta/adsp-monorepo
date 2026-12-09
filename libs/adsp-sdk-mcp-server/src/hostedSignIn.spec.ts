import { decode, JwtPayload } from 'jsonwebtoken';
import * as fs from 'fs';
import { createServer, Server as HttpServer } from 'http';
import type { AddressInfo } from 'net';
import { TEST_CORE_REALM, TEST_PUBLIC_URL, TEST_SERVER_CLIENT_ID, TEST_TENANT_CLIENT_ID } from './fixtures/authTestKit';
import {
  authHeaders,
  listen,
  postMcp,
  RunningApp,
  startTestAuth,
  stop,
  stopTestAuth,
  testAuth,
  testConfig,
  waitFor,
} from './fixtures/httpTestKit';
import { FIXTURE_DOCS_ROOT } from './fixtures/toolContract';
import { createMcpHttpApp } from './http';

const LIST_MY_TENANTS = {
  jsonrpc: '2.0',
  id: 7,
  method: 'tools/call',
  params: { name: 'list_my_tenants', arguments: {} },
};
const TENANT = {
  id: 'urn:ads:platform:tenant-service:v2:/tenants/1',
  name: 'Alpha',
  realm: 'alpha-realm',
  status: 'active',
};

interface TenantRequest {
  authorization: string;
  adminEmail: string | null;
}

/** Directory, tenant-service and configuration-service on one port, recording what they were sent. */
async function startPlatform(): Promise<{
  server: HttpServer;
  url: string;
  tenantRequests: TenantRequest[];
  configurationRequests: string[];
}> {
  const tenantRequests: TenantRequest[] = [];
  const configurationRequests: string[] = [];
  let url = '';
  const server = createServer((req, res) => {
    const requestUrl = new URL(req.url ?? '/', url);
    if (requestUrl.pathname === '/directory/v2/namespaces/platform/entries') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify([
          { urn: 'urn:ads:platform:tenant-service:v2', url: `${url}/api/tenant/v2` },
          { urn: 'urn:ads:platform:configuration-service:v2', url },
        ]),
      );
      return;
    }
    if (requestUrl.pathname === '/configuration/v2/configuration/platform/tenant-service/latest') {
      configurationRequests.push(req.headers.authorization ?? '');
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
      return;
    }
    if (requestUrl.pathname === '/api/tenant/v2/tenants') {
      tenantRequests.push({
        authorization: req.headers.authorization ?? '',
        adminEmail: requestUrl.searchParams.get('adminEmail'),
      });
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ results: [TENANT] }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolveListening) => server.listen(0, '127.0.0.1', resolveListening));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, url, tenantRequests, configurationRequests };
}

beforeAll(startTestAuth);
afterAll(stopTestAuth);

describe('signing in to list tenants on hosted /mcp', () => {
  let platform: Awaited<ReturnType<typeof startPlatform>>;
  let running: RunningApp | undefined;

  beforeAll(async () => {
    platform = await startPlatform();
  });

  afterAll(async () => {
    platform.server.closeAllConnections();
    await new Promise((resolveClosed) => platform.server.close(resolveClosed));
  });

  afterEach(async () => {
    if (running) {
      await stop(running);
      running = undefined;
    }
  });

  async function start(): Promise<RunningApp> {
    running = await listen(
      createMcpHttpApp({
        docsRoot: FIXTURE_DOCS_ROOT,
        config: testConfig({ auth: testAuth().hostedAuth(TEST_PUBLIC_URL, platform.url), rateLimitPerMinute: 0 }),
      }),
    );
    return running;
  }

  async function listMyTenants(app: RunningApp, caller: Record<string, unknown> = {}) {
    const response = await postMcp(app.endpoint, LIST_MY_TENANTS, authHeaders(caller));
    expect(response.status).toBe(200);
    return response.json();
  }

  /** Follows the sign-in link the way the browser and Keycloak would; `claims` shape the token Keycloak returns. */
  async function completeSignIn(app: RunningApp, signInUrl: string, claims: Record<string, unknown> = {}) {
    const state = new URL(signInUrl).searchParams.get('state') as string;
    const start = await fetch(new URL(`/oauth/start?state=${state}`, app.endpoint), { redirect: 'manual' });
    const authorize = new URL(start.headers.get('location') as string);
    const code = testAuth().issueCode(TEST_CORE_REALM, authorize.searchParams.get('code_challenge') as string, {
      claims,
    });
    return fetch(new URL(`/oauth/callback?code=${code}&state=${state}`, app.endpoint));
  }

  async function signInUrl(app: RunningApp, caller: Record<string, unknown> = {}): Promise<string> {
    const body = await listMyTenants(app, caller);
    expect(body.error.code).toBe(-32042);
    return body.error.data.elicitations[0].url;
  }

  /** The GET /mcp stream an MCP client holds open; `received()` is everything read from it so far. */
  async function openEventStream(app: RunningApp, caller: Record<string, unknown> = {}) {
    const abort = new AbortController();
    const response = await fetch(app.endpoint, {
      headers: { accept: 'text/event-stream', ...authHeaders(caller) },
      signal: abort.signal,
    });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let received = '';
    const reading = (async () => {
      try {
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          received += decoder.decode(chunk.value, { stream: true });
        }
      } catch {
        // Aborted by close().
      }
    })();
    return {
      received: () => received,
      close: async () => {
        abort.abort();
        await reading;
      },
    };
  }

  it("tells only the caller's open event stream that their sign-in is complete", async () => {
    const app = await start();
    const own = await openEventStream(app);
    const other = await openEventStream(app, { sub: 'user-2' });
    try {
      const [elicitation] = (await listMyTenants(app)).error.data.elicitations;
      await completeSignIn(app, elicitation.url);
      await waitFor(() => own.received().length > 0);

      const notification = {
        jsonrpc: '2.0',
        method: 'notifications/elicitation/complete',
        params: { elicitationId: elicitation.elicitationId },
      };
      expect(own.received()).toBe(`event: message\ndata: ${JSON.stringify(notification)}\n\n`);
      expect(other.received()).toBe('');
    } finally {
      await Promise.all([own.close(), other.close()]);
    }
  });

  it('sends no completion when the sign-in fails', async () => {
    const app = await start();
    const stream = await openEventStream(app);
    try {
      await completeSignIn(app, await signInUrl(app), { sub: 'user-2' });

      expect(stream.received()).toBe('');
    } finally {
      await stream.close();
    }
  });

  it('asks for a sign-in with one URL elicitation, then lists the tenants once the user has signed in', async () => {
    const app = await start();

    const first = await listMyTenants(app);
    const [elicitation] = first.error.data.elicitations;
    const callback = await completeSignIn(app, elicitation.url);
    const retried = await listMyTenants(app);

    expect(first.error.data.elicitations).toHaveLength(1);
    expect(elicitation).toMatchObject({
      mode: 'url',
      url: expect.stringMatching(`^${TEST_PUBLIC_URL}/oauth/start\\?state=`),
    });
    expect(first.error.message).toContain(elicitation.url);
    expect(callback.status).toBe(200);
    expect(retried.result.structuredContent.tenants).toEqual([
      { id: TENANT.id, name: TENANT.name, realm: TENANT.realm },
    ]);
  });

  it("calls tenant-service only with the server's own token, for the signed-in user's email", async () => {
    const app = await start();
    await completeSignIn(app, await signInUrl(app));
    const before = platform.tenantRequests.length;

    await listMyTenants(app);

    const [request] = platform.tenantRequests.slice(before);
    const serverToken = decode(request.authorization.replace('Bearer ', '')) as JwtPayload;
    expect(serverToken['azp']).toBe(TEST_SERVER_CLIENT_ID);
    expect(serverToken.aud).toBe('urn:ads:platform:tenant-service');
    expect(request.adminEmail).toBe('user-1@example.test');
  });

  it("refuses a sign-in that returns another user's token, and keeps asking", async () => {
    const app = await start();

    const callback = await completeSignIn(app, await signInUrl(app), { sub: 'user-2' });

    expect(callback.status).toBe(400);
    expect((await listMyTenants(app)).error.code).toBe(-32042);
  });

  it('never asks tenant-service about an email Keycloak has not verified', async () => {
    const app = await start();
    await completeSignIn(app, await signInUrl(app), { email_verified: false });
    const before = platform.tenantRequests.length;

    const body = await listMyTenants(app);

    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain("isn't verified");
    expect(platform.tenantRequests.length).toBe(before);
  });

  it('never uses one user’s sign-in for another', async () => {
    const app = await start();
    await completeSignIn(app, await signInUrl(app));

    const otherUser = await listMyTenants(app, { sub: 'user-2' });

    expect(otherUser.error.code).toBe(-32042);
  });

  it('refuses a replayed callback', async () => {
    const app = await start();
    const url = await signInUrl(app);
    const state = new URL(url).searchParams.get('state');
    await completeSignIn(app, url);

    const replay = await fetch(new URL(`/oauth/callback?code=any&state=${state}`, app.endpoint));

    expect(replay.status).toBe(400);
  });

  it('asks for a sign-in again after a restart, and that sign-in works', async () => {
    const before = await start();
    await completeSignIn(before, await signInUrl(before));
    await stop(before);

    const after = await start();
    const url = await signInUrl(after);
    await completeSignIn(after, url);

    expect((await listMyTenants(after)).result.structuredContent.tenants).toHaveLength(1);
  });

  it('never logs or writes a token, code or state', async () => {
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(console, level).mockImplementation(() => undefined),
    );
    const writeSpies = (
      ['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'createWriteStream'] as const
    ).map((method) => jest.spyOn(fs, method));
    try {
      const app = await start();
      const url = await signInUrl(app);
      await completeSignIn(app, url, { sub: 'user-2' });
      await completeSignIn(app, await signInUrl(app));
      await listMyTenants(app);

      const logged = consoleSpies.flatMap((spy) => spy.mock.calls.flat().map(String)).join('\n');
      expect(logged).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
      expect(logged).not.toContain(new URL(url).searchParams.get('state'));
      expect(writeSpies.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0, 0, 0]);
    } finally {
      [...consoleSpies, ...writeSpies].forEach((spy) => spy.mockRestore());
    }
  });
});

describe('signing in to a tenant from a live tool on hosted /mcp', () => {
  const TENANT_ADMIN = { 'urn:ads:platform:tenant-service': { roles: ['tenant-admin'] } };
  let platform: Awaited<ReturnType<typeof startPlatform>>;
  let running: RunningApp | undefined;

  beforeAll(async () => {
    platform = await startPlatform();
  });

  afterAll(async () => {
    platform.server.closeAllConnections();
    await new Promise((resolveClosed) => platform.server.close(resolveClosed));
  });

  afterEach(async () => {
    if (running) {
      await stop(running);
      running = undefined;
    }
  });

  async function start(): Promise<RunningApp> {
    running = await listen(
      createMcpHttpApp({
        docsRoot: FIXTURE_DOCS_ROOT,
        config: testConfig({ auth: testAuth().hostedAuth(TEST_PUBLIC_URL, platform.url), rateLimitPerMinute: 0 }),
      }),
    );
    return running;
  }

  async function listServiceRoles(app: RunningApp, tenant: string, caller: Record<string, unknown> = {}) {
    const call = {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'list_service_roles', arguments: { tenant } },
    };
    const response = await postMcp(app.endpoint, call, authHeaders(caller));
    expect(response.status).toBe(200);
    return response.json();
  }

  /** Follows a sign-in link to whichever realm `/oauth/start` sends the browser to. */
  async function completeSignIn(app: RunningApp, signInUrl: string, claims: Record<string, unknown> = {}) {
    const state = new URL(signInUrl).searchParams.get('state') as string;
    const start = await fetch(new URL(`/oauth/start?state=${state}`, app.endpoint), { redirect: 'manual' });
    const authorize = new URL(start.headers.get('location') as string);
    const realm = /\/auth\/realms\/([^/]+)\//.exec(authorize.pathname)?.[1] as string;
    const code = testAuth().issueCode(realm, authorize.searchParams.get('code_challenge') as string, { claims });
    return { authorize, callback: await fetch(new URL(`/oauth/callback?code=${code}&state=${state}`, app.endpoint)) };
  }

  async function promptedUrl(body: {
    error?: { code: number; message: string; data: { elicitations: { url: string }[] } };
  }) {
    expect(body.error?.code).toBe(-32042);
    expect(body.error?.data.elicitations).toHaveLength(1);
    const [{ url }] = body.error?.data.elicitations ?? [];
    expect(body.error?.message).toContain(url);
    return url;
  }

  async function signedInToCore(app: RunningApp) {
    await completeSignIn(app, await promptedUrl(await listServiceRoles(app, TENANT.name)));
  }

  it('asks for a tenant sign-in through the core broker, then calls ADSP with the tenant token', async () => {
    const app = await start();
    await signedInToCore(app);

    const { authorize, callback } = await completeSignIn(
      app,
      await promptedUrl(await listServiceRoles(app, TENANT.name)),
      { resource_access: TENANT_ADMIN },
    );
    const before = platform.configurationRequests.length;
    const retried = await listServiceRoles(app, TENANT.name);

    expect(authorize.pathname).toBe(`/auth/realms/${TENANT.realm}/protocol/openid-connect/auth`);
    expect(authorize.searchParams.get('client_id')).toBe(TEST_TENANT_CLIENT_ID);
    expect(authorize.searchParams.get('kc_idp_hint')).toBe('core');
    expect(callback.status).toBe(200);
    expect(retried.result.isError).toBeFalsy();
    const [authorization] = platform.configurationRequests.slice(before);
    const tenantToken = decode(authorization.replace('Bearer ', '')) as JwtPayload;
    expect(tenantToken['azp']).toBe(TEST_TENANT_CLIENT_ID);
    expect(tenantToken.iss).toBe(testAuth().issuer(TENANT.realm));
  });

  it('stores nothing for a user who is not a tenant admin, and names the tenant on the retry', async () => {
    const app = await start();
    await signedInToCore(app);

    const { callback } = await completeSignIn(app, await promptedUrl(await listServiceRoles(app, TENANT.name)));
    const retried = await listServiceRoles(app, TENANT.name);

    expect(callback.status).toBe(400);
    expect(retried.result.isError).toBe(true);
    expect(retried.result.content[0].text).toContain(`not a tenant admin of ${TENANT.name}`);
    await promptedUrl(await listServiceRoles(app, TENANT.name));
  });

  it('refuses a tenant token for another email than the core sign-in', async () => {
    const app = await start();
    await signedInToCore(app);

    const { callback } = await completeSignIn(app, await promptedUrl(await listServiceRoles(app, TENANT.name)), {
      resource_access: TENANT_ADMIN,
      email: 'someone-else@example.test',
    });

    expect(callback.status).toBe(400);
    expect((await listServiceRoles(app, TENANT.name)).result.content[0].text).toContain('same account');
  });

  it('never uses a tenant sign-in for another tenant or another user', async () => {
    const app = await start();
    await signedInToCore(app);
    await completeSignIn(app, await promptedUrl(await listServiceRoles(app, TENANT.name)), {
      resource_access: TENANT_ADMIN,
    });

    await promptedUrl(await listServiceRoles(app, 'beta-realm'));
    await promptedUrl(await listServiceRoles(app, TENANT.name, { sub: 'user-2' }));
  });

  it('asks for the tenant sign-in again after a restart', async () => {
    const before = await start();
    await signedInToCore(before);
    await completeSignIn(before, await promptedUrl(await listServiceRoles(before, TENANT.name)), {
      resource_access: TENANT_ADMIN,
    });
    await stop(before);

    const after = await start();
    await signedInToCore(after);

    await promptedUrl(await listServiceRoles(after, TENANT.name));
  });
});
