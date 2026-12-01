import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { HostedMcpServerConfig } from './config';
import { TEST_CORE_REALM } from './fixtures/authTestKit';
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
  TOOLS_LIST_REQUEST,
} from './fixtures/httpTestKit';
import { callForContract, FIXTURE_DOCS_ROOT, TOOL_CONTRACT } from './fixtures/toolContract';
import { createMcpHttpApp } from './http';
import { HTTP_INSTRUCTIONS } from './instructions';

const PUBLIC_URL = 'https://mcp.example.test';
const OFFLINE_TOOL_NAMES = [
  'find_adsp_services',
  'search_adsp_docs',
  'list_adsp_docs',
  'read_adsp_doc',
  'search_sdk_reference',
  'get_platform_quickstart',
  'get_app_quickstart',
  'diagnose_adsp_error',
  'get_adsp_mcp_server_info',
  'list_service_apis',
  'search_service_endpoints',
  'read_service_endpoint',
];
const METADATA_PATH = '/.well-known/oauth-protected-resource/mcp';
const INITIALIZE_REQUEST = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test-client', version: '0.0.1' } },
};
const ALLOWED = 'http://allowed.test';

beforeAll(startTestAuth);
afterAll(stopTestAuth);

describe('HTTP sign-in', () => {
  let running: RunningApp | undefined;

  async function start(overrides: Partial<HostedMcpServerConfig> = {}) {
    running = await listen(
      createMcpHttpApp({
        docsRoot: FIXTURE_DOCS_ROOT,
        config: testConfig({ auth: testAuth().hostedAuth(PUBLIC_URL), corsOrigins: [ALLOWED], ...overrides }),
      }),
    );
    return running;
  }

  afterEach(async () => {
    if (running) {
      await stop(running);
      running = undefined;
    }
  });

  it('answers a request without a token with 401 and the metadata URL', async () => {
    const { endpoint } = await start();

    const response = await postMcp(endpoint, TOOLS_LIST_REQUEST, { authorization: '' });

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${PUBLIC_URL}${METADATA_PATH}"`);
  });

  it('serves a signed-in request every tool', async () => {
    const { endpoint } = await start();

    const response = await postMcp(endpoint, TOOLS_LIST_REQUEST);

    expect(response.status).toBe(200);
    expect((await response.json()).result.tools).toHaveLength(15);
  });

  it('serves the offline tools only to signed-in requests', async () => {
    const { endpoint } = await start();
    const offlineCall = {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'list_adsp_docs', arguments: {} },
    };

    const statuses = await Promise.all(
      [TOOLS_LIST_REQUEST, offlineCall].map(
        async (body) => (await postMcp(endpoint, body, { authorization: '' })).status,
      ),
    );

    expect(statuses).toEqual([401, 401]);
  });

  it.each([
    ['a tenant-realm token', () => testAuth().sign('another-realm')],
    ['a core token from adsp-cli', () => testAuth().sign(TEST_CORE_REALM, { azp: 'adsp-cli' })],
    ['a core token from adsp-cli-ci', () => testAuth().sign(TEST_CORE_REALM, { azp: 'adsp-cli-ci' })],
    [
      'a core token with the old audience URN',
      () => testAuth().sign(TEST_CORE_REALM, {}, { audience: 'urn:ads:platform:adsp-sdk-mcp-server' }),
    ],
  ])('rejects %s', async (_description, token) => {
    const { endpoint } = await start();

    const response = await postMcp(endpoint, TOOLS_LIST_REQUEST, { authorization: `Bearer ${token()}` });

    expect(response.status).toBe(401);
  });

  it('serves the protected-resource metadata through the Origin guard', async () => {
    const { endpoint } = await start();
    const metadata = new URL(METADATA_PATH, endpoint);

    const allowed = await fetch(metadata, { headers: { origin: ALLOWED } });
    const disallowed = await fetch(metadata, { headers: { origin: 'http://evil.test' } });

    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(ALLOWED);
    expect(await allowed.json()).toMatchObject({
      resource: `${PUBLIC_URL}/mcp`,
      authorization_servers: [testAuth().issuer(TEST_CORE_REALM)],
    });
    expect(disallowed.status).toBe(403);
  });

  it('no longer serves the per-realm endpoint or its metadata', async () => {
    const { endpoint } = await start();

    const realmEndpoint = await postMcp(new URL('/mcp/test-realm', endpoint), TOOLS_LIST_REQUEST);
    const realmMetadata = await fetch(new URL(`${METADATA_PATH}/test-realm`, endpoint));

    expect([realmEndpoint.status, realmMetadata.status]).toEqual([404, 404]);
  });

  it('lets browsers send Authorization and read WWW-Authenticate', async () => {
    const { endpoint } = await start();

    const preflight = await fetch(endpoint, { method: 'OPTIONS', headers: { origin: ALLOWED } });

    expect(preflight.headers.get('access-control-allow-headers')?.split(', ')).toContain('Authorization');
    expect(preflight.headers.get('access-control-expose-headers')?.split(', ')).toContain('WWW-Authenticate');
  });

  it('rate-limits clients before checking their token', async () => {
    const { endpoint } = await start({ rateLimitPerMinute: 1, trustedProxy: 'loopback' });
    const anonymous = { authorization: '', 'x-forwarded-for': '203.0.113.9' };

    await (await postMcp(endpoint, TOOLS_LIST_REQUEST, anonymous)).text();
    const limited = await postMcp(endpoint, TOOLS_LIST_REQUEST, anonymous);

    expect(limited.status).toBe(429);
  });

  it('shares one rate limit between /mcp and the sign-in routes', async () => {
    const { endpoint } = await start({ rateLimitPerMinute: 1, trustedProxy: 'loopback' });
    const client = { 'x-forwarded-for': '203.0.113.10' };

    await (await postMcp(endpoint, TOOLS_LIST_REQUEST, client)).text();
    const limited = await fetch(new URL('/oauth/start?state=x', endpoint), { headers: client });

    expect(limited.status).toBe(429);
  });

  it('keeps unauthenticated requests out of the in-flight slots', async () => {
    const { endpoint } = await start({ maxInFlight: 1, inFlightWaitMs: 0, rateLimitPerMinute: 0 });

    const anonymous = await Promise.all(
      Array.from({ length: 5 }, () => postMcp(endpoint, TOOLS_LIST_REQUEST, { authorization: '' })),
    );
    const signedIn = await postMcp(endpoint, TOOLS_LIST_REQUEST);

    expect(anonymous.map((response) => response.status)).toEqual([401, 401, 401, 401, 401]);
    expect(signedIn.status).toBe(200);
  });

  it('tells the model about signing in through the AI client, never about adsp-cli or tenant URLs', async () => {
    const { endpoint } = await start();

    const { result } = await (await postMcp(endpoint, INITIALIZE_REQUEST)).json();

    expect(result.instructions).toBe(HTTP_INSTRUCTIONS);
    expect(result.instructions).not.toContain('adsp-cli login');
    expect(result.instructions).not.toContain('/mcp/<');
  });

  it('keeps the tool contract unchanged for a signed-in client', async () => {
    const { endpoint } = await start();
    const client = new Client({ name: 'test-client', version: '0.0.1' });
    await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: authHeaders() } }));

    const outcomes = [];
    for (const { call } of TOOL_CONTRACT.calls) {
      outcomes.push(await callForContract(client, call));
    }
    await client.close();

    expect(outcomes).toEqual(TOOL_CONTRACT.calls.map(({ outcome }) => outcome));
  });

  it('answers DELETE /mcp with 405', async () => {
    const { endpoint } = await start();

    const response = await fetch(endpoint, { method: 'DELETE' });

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, POST');
  });

  it('answers GET /mcp without a token with 401 and the metadata URL', async () => {
    const { endpoint } = await start();

    const response = await fetch(endpoint, { headers: { accept: 'text/event-stream' } });

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${PUBLIC_URL}${METADATA_PATH}"`);
  });
});
