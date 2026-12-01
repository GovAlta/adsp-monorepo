import { decode, JwtPayload } from 'jsonwebtoken';
import * as fs from 'fs';
import { createServer, Server as HttpServer } from 'http';
import type { AddressInfo } from 'net';
import { TEST_CORE_REALM, TEST_PUBLIC_URL, TEST_SERVER_CLIENT_ID } from './fixtures/authTestKit';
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

/** Directory and tenant-service on one port, recording what tenant-service was sent. */
async function startPlatform(): Promise<{ server: HttpServer; url: string; tenantRequests: TenantRequest[] }> {
  const tenantRequests: TenantRequest[] = [];
  let url = '';
  const server = createServer((req, res) => {
    const requestUrl = new URL(req.url ?? '/', url);
    if (requestUrl.pathname === '/directory/v2/namespaces/platform/entries') {
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify([{ urn: 'urn:ads:platform:tenant-service:v2', url: `${url}/api/tenant/v2` }]));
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
  return { server, url, tenantRequests };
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
