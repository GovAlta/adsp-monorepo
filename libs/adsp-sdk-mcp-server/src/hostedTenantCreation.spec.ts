import { createServer, Server as HttpServer } from 'http';
import type { AddressInfo } from 'net';
import { TEST_CORE_REALM, TEST_PUBLIC_URL } from './fixtures/authTestKit';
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
} from './fixtures/httpTestKit';
import { FIXTURE_DOCS_ROOT } from './fixtures/toolContract';
import { createMcpHttpApp } from './http';

const TENANT_URN = 'urn:ads:platform:tenant-service:v2:/tenants/64f0c0ffee';
const BETA_TESTER = { realm_access: { roles: ['beta-tester'] } };

const createTenantCall = (name: string) => ({
  jsonrpc: '2.0',
  id: 9,
  method: 'tools/call',
  params: { name: 'create_tenant', arguments: { name } },
});

const listMyTenantsCall = {
  jsonrpc: '2.0',
  id: 8,
  method: 'tools/call',
  params: { name: 'list_my_tenants', arguments: {} },
};

interface CreateRequest {
  authorization: string;
  body: unknown;
}

/** Directory and tenant-service on one port. `status` is what GET /tenants/:id reports for the created tenant. */
async function startPlatform() {
  const creates: CreateRequest[] = [];
  const platform = { status: 'provisioning', creates, server: undefined as unknown as HttpServer, url: '' };
  platform.server = createServer(async (req, res) => {
    const requestUrl = new URL(req.url ?? '/', platform.url);
    const sendJson = (status: number, body: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (requestUrl.pathname === '/directory/v2/namespaces/platform/entries') {
      sendJson(200, [{ urn: 'urn:ads:platform:tenant-service:v2', url: `${platform.url}/api/tenant/v2` }]);
      return;
    }
    if (requestUrl.pathname === '/api/tenant/v2/tenants' && req.method === 'GET') {
      sendJson(200, { results: [] });
      return;
    }
    if (requestUrl.pathname === '/api/tenant/v2/tenants' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      creates.push({
        authorization: req.headers.authorization ?? '',
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
      });
      sendJson(202, { id: TENANT_URN, name: 'Child Care', status: 'provisioning' });
      return;
    }
    if (requestUrl.pathname === '/api/tenant/v2/tenants/64f0c0ffee') {
      sendJson(200, { id: TENANT_URN, name: 'Child Care', realm: 'f00d', status: platform.status });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolveListening) => platform.server.listen(0, '127.0.0.1', resolveListening));
  platform.url = `http://127.0.0.1:${(platform.server.address() as AddressInfo).port}`;
  return platform;
}

beforeAll(startTestAuth);
afterAll(stopTestAuth);

describe('creating a tenant on hosted /mcp', () => {
  let platform: Awaited<ReturnType<typeof startPlatform>>;
  let app: RunningApp;

  beforeEach(async () => {
    platform = await startPlatform();
    app = await listen(
      createMcpHttpApp({
        docsRoot: FIXTURE_DOCS_ROOT,
        config: testConfig({ auth: testAuth().hostedAuth(TEST_PUBLIC_URL, platform.url), rateLimitPerMinute: 0 }),
      }),
    );
  });

  afterEach(async () => {
    await stop(app);
    platform.server.closeAllConnections();
    await new Promise((resolveClosed) => platform.server.close(resolveClosed));
  });

  const onApp = (link: string) => new URL(`${new URL(link).pathname}${new URL(link).search}`, app.endpoint);

  async function callCreateTenant(name = 'Child Care', caller: Record<string, unknown> = {}) {
    const response = await postMcp(app.endpoint, createTenantCall(name), authHeaders(caller));
    expect(response.status).toBe(200);
    return response.json();
  }

  /** Follows /oauth/start the way the browser and Keycloak would, and returns the callback's response. */
  async function browserSignIn(state: string, claims: Record<string, unknown>) {
    const start = await fetch(onApp(`${TEST_PUBLIC_URL}/oauth/start?state=${state}`), { redirect: 'manual' });
    const authorize = new URL(start.headers.get('location') as string);
    const code = testAuth().issueCode(TEST_CORE_REALM, authorize.searchParams.get('code_challenge') as string, {
      claims,
    });
    return fetch(onApp(`${TEST_PUBLIC_URL}/oauth/callback?code=${code}&state=${state}`));
  }

  /** As after list_my_tenants: the server already holds a sign-in for the caller. */
  async function signInToServer(claims: Record<string, unknown> = BETA_TESTER) {
    const response = await postMcp(app.endpoint, listMyTenantsCall, authHeaders());
    const [signIn] = (await response.json()).error.data.elicitations;
    await browserSignIn(new URL(signIn.url).searchParams.get('state') as string, claims);
  }

  /** Opens the confirmation link and signs the browser in; returns the page the browser lands on. */
  async function openConfirmation(link: string, claims: Record<string, unknown> = BETA_TESTER) {
    const confirm = await fetch(onApp(link), { redirect: 'manual' });
    expect(confirm.status).toBe(302);
    const pageSignIn = new URL(confirm.headers.get('location') as string);
    expect(pageSignIn.href.startsWith(`${TEST_PUBLIC_URL}/oauth/start?state=`)).toBe(true);
    const page = await browserSignIn(pageSignIn.searchParams.get('state') as string, claims);
    const html = await page.text();
    return { status: page.status, html, formToken: /name="token" value="([A-Za-z0-9_-]+)"/.exec(html)?.[1] };
  }

  const submit = (formToken: string, action: string) =>
    fetch(onApp(`${TEST_PUBLIC_URL}/tenants/confirm`), {
      method: 'POST',
      body: new URLSearchParams({ token: formToken, action }),
    });

  it('creates the tenant only after the user confirms in the browser, then reports its progress', async () => {
    // No separate sign-in for the server first: signing in on the confirmation page is enough.
    const asked = await callCreateTenant();
    const [confirmation] = asked.error.data.elicitations;
    expect(asked.error.code).toBe(-32042);
    expect(confirmation.url.startsWith(`${TEST_PUBLIC_URL}/tenants/confirm?state=`)).toBe(true);

    const page = await openConfirmation(confirmation.url);
    expect(page.status).toBe(200);
    expect(page.html).toContain('Child Care');
    expect(platform.creates).toEqual([]);

    const created = await submit(page.formToken as string, 'create');
    expect(created.status).toBe(200);
    expect(platform.creates).toEqual([
      { authorization: expect.stringMatching(/^Bearer /), body: { name: 'Child Care' } },
    ]);

    const provisioning = await callCreateTenant();
    expect(provisioning.result.structuredContent).toEqual({
      status: 'provisioning',
      tenant: { id: '64f0c0ffee', name: 'Child Care' },
    });

    platform.status = 'active';
    const active = await callCreateTenant();
    expect(active.result.structuredContent).toEqual({
      status: 'active',
      tenant: { id: '64f0c0ffee', name: 'Child Care', realm: 'f00d' },
    });
    expect(platform.creates).toHaveLength(1);
  });

  it("never calls tenant-service with the caller's own MCP token", async () => {
    await signInToServer();
    const [confirmation] = (await callCreateTenant()).error.data.elicitations;
    const page = await openConfirmation(confirmation.url);

    await submit(page.formToken as string, 'create');

    expect(platform.creates[0].authorization).not.toBe(authHeaders().authorization);
  });

  it('creates nothing when another user signs in on the confirmation page', async () => {
    await signInToServer();
    const [confirmation] = (await callCreateTenant()).error.data.elicitations;

    const page = await openConfirmation(confirmation.url, { ...BETA_TESTER, sub: 'user-2' });

    expect(page.status).toBe(400);
    expect(page.formToken).toBeUndefined();
    expect(platform.creates).toEqual([]);
  });

  it('shows no Create button when the user who signs in on the page lacks the beta-tester role', async () => {
    const [confirmation] = (await callCreateTenant()).error.data.elicitations;

    const page = await openConfirmation(confirmation.url, { realm_access: { roles: ['offline_access'] } });

    expect(page.status).toBe(400);
    expect(page.html).toContain('beta-tester');
    expect(page.formToken).toBeUndefined();
    expect(platform.creates).toEqual([]);
  });

  it('refuses at once, without a confirmation, when the server already holds a sign-in without the role', async () => {
    await signInToServer({ realm_access: { roles: ['offline_access'] } });

    const refused = await callCreateTenant();

    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0].text).toContain('beta-tester');
  });

  it('creates nothing on Cancel, and a new call asks for a new confirmation', async () => {
    await signInToServer();
    const [first] = (await callCreateTenant()).error.data.elicitations;
    const page = await openConfirmation(first.url);

    await submit(page.formToken as string, 'cancel');
    const [second] = (await callCreateTenant()).error.data.elicitations;

    expect(platform.creates).toEqual([]);
    expect(second.url).not.toBe(first.url);
  });

  it('offers the tool only on the hosted server, with write annotations', async () => {
    const response = await postMcp(app.endpoint, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const { tools } = (await response.json()).result;

    expect(tools.find(({ name }: { name: string }) => name === 'create_tenant')?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
  });
});
