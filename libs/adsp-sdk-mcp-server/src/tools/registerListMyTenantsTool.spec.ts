class MockHttpRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

class MockServiceNotInDirectoryError extends Error {}

jest.mock('@abgov/adsp-cli', () => ({
  getServiceUrls: jest.fn(),
  HttpRequestError: MockHttpRequestError,
  ServiceNotInDirectoryError: MockServiceNotInDirectoryError,
}));

import { getServiceUrls } from '@abgov/adsp-cli';
import { CallToolResult, UrlElicitationRequiredError } from '@modelcontextprotocol/sdk/types.js';
import { createMetricsTestKit, MetricsTestKit } from '../fixtures/metricsTestKit';
import { installMetrics } from '../metrics';
import { createListMyTenantsTools } from './registerListMyTenantsTool';
import type { CallerSignIn } from './types';

const mockGetServiceUrls = getServiceUrls as jest.Mock;
const [listMyTenants] = createListMyTenantsTools();
const TENANT_SERVICE_URL = 'https://tenant.example.test/api/tenant/v2';
const CREATE_TENANT_NOTE = 'The user can also create a new tenant; ask them if they want one.';

let caller: jest.Mocked<CallerSignIn>;
let fetchSpy: jest.SpyInstance;

function textOf(result: CallToolResult): string {
  return (result.content[0] as { type: 'text'; text: string }).text;
}

function tenantsResponse(results: unknown[], status = 200): Response {
  return new Response(JSON.stringify({ results, page: { size: results.length } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  caller = {
    directoryServiceUrl: 'https://directory.example.test',
    getCoreToken: jest
      .fn()
      .mockResolvedValue({ accessToken: 'server-token', email: 'dev+mcp@example.test', emailVerified: true }),
    findCoreToken: jest.fn(),
    forgetCoreToken: jest.fn(),
    getTenantToken: jest.fn(),
    forgetTenantToken: jest.fn(),
  };
  mockGetServiceUrls.mockResolvedValue({ 'urn:ads:platform:tenant-service:v2': TENANT_SERVICE_URL });
  fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(tenantsResponse([]));
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
});

describe('list_my_tenants', () => {
  it('takes no arguments and only reads', () => {
    expect(listMyTenants.inputSchema).toEqual({ type: 'object', properties: {} });
    expect(listMyTenants.annotations).toEqual({ readOnlyHint: true });
  });

  it("asks tenant-service with the server's token for the tenants the user's email administers", async () => {
    await listMyTenants.handler({ adminEmail: 'someone-else@example.test' }, { caller });

    const [url, init] = fetchSpy.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe(`${TENANT_SERVICE_URL}/tenants?adminEmail=dev%2Bmcp%40example.test`);
    expect(init.headers).toEqual({ Authorization: 'Bearer server-token' });
    expect(mockGetServiceUrls).toHaveBeenCalledWith('https://directory.example.test');
  });

  it('returns only the active tenants, and always offers creating one', async () => {
    fetchSpy.mockResolvedValue(
      tenantsResponse([
        {
          id: 'urn:ads:platform:tenant-service:v2:/tenants/1',
          name: 'Alpha',
          realm: 'alpha-realm',
          status: 'active',
          adminEmail: 'x',
        },
        { id: 'urn:ads:platform:tenant-service:v2:/tenants/2', name: 'Beta', realm: 'beta-realm', status: 'archived' },
      ]),
    );

    const result = await listMyTenants.handler({}, { caller });

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({
      tenants: [{ id: 'urn:ads:platform:tenant-service:v2:/tenants/1', name: 'Alpha', realm: 'alpha-realm' }],
      canCreateTenant: true,
      note: CREATE_TENANT_NOTE,
    });
    expect(textOf(result)).toContain('- Alpha (realm: alpha-realm, id: urn:ads:platform:tenant-service:v2:/tenants/1)');
    expect(textOf(result)).toContain(CREATE_TENANT_NOTE);
  });

  it('offers creating a tenant when the user has none', async () => {
    const result = await listMyTenants.handler({}, { caller });

    expect(result.structuredContent).toEqual({ tenants: [], canCreateTenant: true, note: CREATE_TENANT_NOTE });
    expect(textOf(result)).toContain(CREATE_TENANT_NOTE);
  });

  it('passes the sign-in prompt on to the client', async () => {
    const prompt = new UrlElicitationRequiredError([
      { mode: 'url', elicitationId: 'e', url: 'https://mcp.example.test/oauth/start?state=s', message: 'Sign in' },
    ]);
    caller.getCoreToken.mockRejectedValue(prompt);

    await expect(listMyTenants.handler({}, { caller })).rejects.toBe(prompt);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('drops a token tenant-service rejects, and asks the user to sign in again through their AI client', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 401 }));

    const result = await listMyTenants.handler({}, { caller });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Sign in again through your AI client');
    expect(textOf(result)).not.toContain('adsp-cli');
    expect(caller.forgetCoreToken).toHaveBeenCalled();
  });

  it('refuses when the ADSP account has no email', async () => {
    caller.getCoreToken.mockResolvedValue({ accessToken: 'server-token' });

    const result = await listMyTenants.handler({}, { caller });

    expect(result.isError).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([false, undefined])('refuses an email that is not verified (emailVerified %p)', async (emailVerified) => {
    caller.getCoreToken.mockResolvedValue({ accessToken: 'server-token', email: 'dev@example.test', emailVerified });

    const result = await listMyTenants.handler({}, { caller });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("isn't verified");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('is only available with a hosted caller', async () => {
    const result = await listMyTenants.handler({});

    expect(result.isError).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['a 5xx', () => fetchSpy.mockResolvedValue(new Response('', { status: 503 })), 'outage'],
    ['a network failure', () => fetchSpy.mockRejectedValue(new TypeError('fetch failed')), 'Could not reach'],
    ['tenant-service missing from the directory', () => mockGetServiceUrls.mockResolvedValue({}), 'directory'],
  ])('explains %s', async (_description, arrange, text) => {
    arrange();

    const result = await listMyTenants.handler({}, { caller });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(text);
  });
});

describe('list_my_tenants upstream error metrics', () => {
  let kit: MetricsTestKit;
  let uninstall: () => void;

  beforeEach(() => {
    kit = createMetricsTestKit();
    ({ uninstall } = installMetrics(kit.provider));
  });

  afterEach(async () => {
    uninstall();
    await kit.shutdown();
  });

  it.each([
    [401, 'http_4xx'],
    [500, 'http_5xx'],
  ])('counts a %i from tenant-service as %s', async (status, errorType) => {
    fetchSpy.mockResolvedValue(new Response('', { status }));

    await listMyTenants.handler({}, { caller });
    await kit.collect();

    expect(kit.points('mcp.live_tool.upstream.errors').map((point) => point.attributes)).toEqual([
      { 'mcp.tool.name': 'list_my_tenants', 'error.type': errorType },
    ]);
  });
});
