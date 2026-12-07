class MockHttpRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

jest.mock('@abgov/adsp-cli', () => ({
  getAccessToken: jest.fn(),
  getDirectoryServiceUrl: jest.fn(),
  getServiceRoles: jest.fn(),
  getServiceConfigurationSchemas: jest.fn(),
  getServiceUrls: jest.fn(),
  HttpRequestError: MockHttpRequestError,
  ServiceNotInDirectoryError: class extends Error {},
}));

jest.mock('./tools/tenants', () => ({ fetchActiveTenants: jest.fn() }));

import {
  getAccessToken,
  getDirectoryServiceUrl,
  getServiceConfigurationSchemas,
  getServiceRoles,
  getServiceUrls,
} from '@abgov/adsp-cli';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { CallToolResult, UrlElicitationRequiredError } from '@modelcontextprotocol/sdk/types.js';
import { createMetricsTestKit, histogramCount, MetricsTestKit } from './fixtures/metricsTestKit';
import { FIXTURE_DOCS_ROOT } from './fixtures/toolContract';
import { installMetrics } from './metrics';
import { createAdspMcpServer, CreateAdspMcpServerOptions, HostedAuthOptions } from './server';
import { ServerSignIn, TenantSignInRejectedError } from './signIn/serverSignIn';
import type { CreationConfirmations } from './tenants/creationConfirmations';
import { createConfigurationSchemaTools } from './tools/registerConfigurationSchemaTool';
import { createServiceRolesTools } from './tools/registerServiceRolesTool';
import { fetchActiveTenants } from './tools/tenants';
import type { CallerSignIn } from './tools/types';

const mockGetAccessToken = getAccessToken as jest.Mock;
const mockGetDirectoryServiceUrl = getDirectoryServiceUrl as jest.Mock;
const mockGetServiceRoles = getServiceRoles as jest.Mock;
const mockGetSchemas = getServiceConfigurationSchemas as jest.Mock;
const mockGetServiceUrls = getServiceUrls as jest.Mock;
const mockFetchActiveTenants = fetchActiveTenants as jest.Mock;

const AUTOTEST = { id: 'tenant-1', name: 'Autotest', realm: 'realm-1' };
const CORE_TOKEN = { accessToken: 'server-token', email: 'dev@example.test', emailVerified: true };

const SIGN_IN_PROMPT = new UrlElicitationRequiredError(
  [
    {
      mode: 'url',
      elicitationId: 'elicitation-1',
      url: 'https://mcp.example.test/oauth/start?state=s',
      message: 'Sign in',
    },
  ],
  'Sign-in required.',
);

function textOf(result: CallToolResult): string {
  return (result.content[0] as { type: 'text'; text: string }).text;
}

function fakeSignIn(): jest.Mocked<ServerSignIn> {
  return {
    getToken: jest.fn().mockRejectedValue(SIGN_IN_PROMPT),
    findToken: jest.fn(),
    forget: jest.fn(),
    beginPageSignIn: jest.fn(),
    authorizationUrl: jest.fn(),
    completeSignIn: jest.fn(),
    cancelSignIn: jest.fn(),
  };
}

function hostedAuth(signIn: ServerSignIn): HostedAuthOptions {
  return {
    directoryServiceUrl: 'https://directory.hosted.test',
    coreRealm: 'core',
    serverClientId: 'urn:ads:platform:adsp-mcp-server',
    tenantClientId: 'urn:ads:platform:adsp-mcp',
    signIn,
    tenantCreation: {
      confirmations: {} as CreationConfirmations,
      confirmUrl: 'https://mcp.example.test/tenants/confirm',
      environment: 'Dev',
    },
  };
}

async function callTool(
  options: CreateAdspMcpServerOptions,
  name: string,
  authInfo?: AuthInfo,
  args: Record<string, unknown> = {},
) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const send = clientTransport.send.bind(clientTransport);
  clientTransport.send = (message, sendOptions) => send(message, { ...sendOptions, authInfo });
  const client = new Client({ name: 'test-client', version: '0.0.1' });
  await Promise.all([
    createAdspMcpServer({ docsRoot: FIXTURE_DOCS_ROOT, ...options }).connect(serverTransport),
    client.connect(clientTransport),
  ]);
  try {
    return (await client.callTool({ name, arguments: args })) as CallToolResult;
  } finally {
    await client.close();
  }
}

const SIGNED_IN: AuthInfo = {
  token: 'caller-token',
  clientId: 'urn:ads:platform:adsp-mcp',
  scopes: [],
  extra: { sub: 'user-42' },
};

beforeEach(() => {
  mockGetAccessToken.mockResolvedValue({ status: 'ok', token: 'cli-token' });
  mockGetDirectoryServiceUrl.mockReturnValue('https://directory.cli.test');
  mockGetServiceRoles.mockResolvedValue([]);
  mockGetSchemas.mockResolvedValue([]);
  mockGetServiceUrls.mockResolvedValue({});
  mockFetchActiveTenants.mockResolvedValue([AUTOTEST]);
});

afterEach(() => {
  jest.resetAllMocks();
});

describe.each([
  ['list_service_roles', createServiceRolesTools('http')[0], mockGetServiceRoles],
  ['get_service_configuration_schema', createConfigurationSchemaTools('http')[0], mockGetSchemas],
] as const)('%s with a hosted caller', (name, tool, upstream) => {
  let caller: jest.Mocked<CallerSignIn>;

  beforeEach(() => {
    caller = {
      directoryServiceUrl: 'https://directory.hosted.test',
      getCoreToken: jest.fn().mockResolvedValue(CORE_TOKEN),
      findCoreToken: jest.fn(),
      forgetCoreToken: jest.fn(),
      getTenantToken: jest.fn().mockResolvedValue({ accessToken: 'tenant-token' }),
      forgetTenantToken: jest.fn(),
    };
  });

  it('requires a tenant over HTTP only', () => {
    expect(tool.inputSchema.required).toEqual(['tenant']);
    expect(tool.inputSchema.properties).toHaveProperty('tenant');
  });

  it("resolves a tenant name to its realm and calls upstream with the server's tenant token", async () => {
    const result = await tool.handler({ tenant: ' autotest ' }, { caller });

    expect(result.isError).toBeFalsy();
    expect(mockFetchActiveTenants).toHaveBeenCalledWith(caller, 'server-token', 'dev@example.test');
    expect(caller.getTenantToken).toHaveBeenCalledWith('realm-1');
    expect(upstream.mock.calls[0].slice(0, 2)).toEqual(['tenant-token', 'https://directory.hosted.test']);
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("accepts a realm that isn't among the tenants the caller administers", async () => {
    await tool.handler({ tenant: 'other-realm' }, { caller });

    expect(caller.getTenantToken).toHaveBeenCalledWith('other-realm');
  });

  it.each([[{}], [{ tenant: '  ' }], [{ tenant: 7 }]])('asks for a tenant when given %p', async (args) => {
    const result = await tool.handler(args, { caller });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('`tenant`');
    expect(caller.getCoreToken).not.toHaveBeenCalled();
  });

  it('refuses a tenant that is neither one of theirs nor a realm, without signing in to it', async () => {
    const result = await tool.handler({ tenant: '../core' }, { caller });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('list_my_tenants');
    expect(caller.getTenantToken).not.toHaveBeenCalled();
  });

  it('refuses to match tenants by an unverified core email', async () => {
    caller.getCoreToken.mockResolvedValue({ ...CORE_TOKEN, emailVerified: false });

    const result = await tool.handler({ tenant: 'Autotest' }, { caller });

    expect(result.isError).toBe(true);
    expect(mockFetchActiveTenants).not.toHaveBeenCalled();
    expect(caller.getTenantToken).not.toHaveBeenCalled();
  });

  it('passes the sign-in prompt for the tenant on, so the client shows it', async () => {
    caller.getTenantToken.mockRejectedValue(SIGN_IN_PROMPT);

    await expect(tool.handler({ tenant: 'Autotest' }, { caller })).rejects.toBe(SIGN_IN_PROMPT);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ['not-tenant-admin', 'You are not a tenant admin of Autotest'],
    ['email-mismatch', 'sign in to Autotest with the same account'],
  ] as const)('names the tenant when its sign-in was rejected as %s', async (reason, text) => {
    caller.getTenantToken.mockRejectedValue(new TenantSignInRejectedError('realm-1', reason));

    const result = await tool.handler({ tenant: 'Autotest' }, { caller });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(text);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forgets only the tenant token when upstream rejects it', async () => {
    upstream.mockRejectedValue(new MockHttpRequestError(401, 'Unauthorized'));

    const result = await tool.handler({ tenant: 'Autotest' }, { caller });

    expect(result.isError).toBe(true);
    expect(caller.forgetTenantToken).toHaveBeenCalledWith('realm-1');
    expect(caller.forgetCoreToken).not.toHaveBeenCalled();
  });

  it('forgets the core token when tenant-service rejects it', async () => {
    mockFetchActiveTenants.mockRejectedValue(new MockHttpRequestError(401, 'Unauthorized'));

    await tool.handler({ tenant: 'Autotest' }, { caller });

    expect(caller.forgetCoreToken).toHaveBeenCalled();
    expect(caller.forgetTenantToken).not.toHaveBeenCalled();
  });

  it('never mentions the adsp-cli login, in its description or its answer', async () => {
    upstream.mockRejectedValue(new MockHttpRequestError(401, 'Unauthorized'));

    const result = await tool.handler({ tenant: 'Autotest' }, { caller });

    expect(tool.description).not.toContain('adsp-cli login');
    expect(textOf(result)).not.toContain('adsp-cli login');
  });
});

describe.each([
  ['list_service_roles', createServiceRolesTools('stdio')[0]],
  ['get_service_configuration_schema', createConfigurationSchemaTools('stdio')[0]],
] as const)('%s over stdio', (_name, tool) => {
  it('takes no tenant', () => {
    expect(tool.inputSchema.properties).not.toHaveProperty('tenant');
    expect(tool.inputSchema.required).toBeUndefined();
  });
});

describe('createAdspMcpServer and the caller', () => {
  it('ignores any sign-in without hostedAuth, so stdio keeps using the CLI login', async () => {
    await callTool({}, 'list_service_roles', SIGNED_IN);

    expect(mockGetAccessToken).toHaveBeenCalled();
    expect(mockGetServiceRoles).toHaveBeenCalledWith('cli-token', 'https://directory.cli.test');
  });

  it("gets the server's own token for the verified caller, never passing the caller's token on", async () => {
    const signIn = fakeSignIn();
    signIn.getToken.mockResolvedValue({ accessToken: 'server-token', email: 'dev@example.test', emailVerified: true });

    await callTool({ hostedAuth: hostedAuth(signIn) }, 'list_my_tenants', SIGNED_IN);

    expect(signIn.getToken).toHaveBeenCalledWith({
      callerSub: 'user-42',
      realm: 'core',
      clientId: 'urn:ads:platform:adsp-mcp-server',
    });
    expect(JSON.stringify(signIn.getToken.mock.calls)).not.toContain('caller-token');
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it('never falls back to the CLI login when the request has no verified caller', async () => {
    const signIn = fakeSignIn();

    const result = await callTool({ hostedAuth: hostedAuth(signIn) }, 'list_my_tenants');

    expect(result.isError).toBe(true);
    expect(signIn.getToken).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("signs the verified caller in to the tenant through the tenant client, matched by the core token's email", async () => {
    const signIn = fakeSignIn();
    signIn.getToken.mockResolvedValueOnce(CORE_TOKEN).mockResolvedValueOnce(CORE_TOKEN);
    signIn.getToken.mockResolvedValueOnce({ accessToken: 'tenant-token' });

    const result = await callTool({ hostedAuth: hostedAuth(signIn) }, 'list_service_roles', SIGNED_IN, {
      tenant: 'Autotest',
    });

    expect(result.isError).toBeFalsy();
    expect(signIn.getToken).toHaveBeenLastCalledWith({
      callerSub: 'user-42',
      realm: 'realm-1',
      clientId: 'urn:ads:platform:adsp-mcp',
      tenant: { email: 'dev@example.test' },
    });
    expect(mockGetServiceRoles).toHaveBeenCalledWith('tenant-token', 'https://directory.hosted.test');
  });

  it('refuses the core realm as a tenant', async () => {
    const signIn = fakeSignIn();
    signIn.getToken.mockResolvedValue(CORE_TOKEN);

    const result = await callTool({ hostedAuth: hostedAuth(signIn) }, 'list_service_roles', SIGNED_IN, {
      tenant: 'core',
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('core realm');
    expect(signIn.getToken.mock.calls.every(([request]) => request.realm === 'core' && !request.tenant)).toBe(true);
  });

  describe('when the caller has to sign in', () => {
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

    it('answers with JSON-RPC error -32042 carrying one URL elicitation, and counts it as sign_in_required', async () => {
      const failure = await callTool({ hostedAuth: hostedAuth(fakeSignIn()) }, 'list_my_tenants', SIGNED_IN).catch(
        (err) => err,
      );
      await kit.collect();

      expect(failure).toBeInstanceOf(UrlElicitationRequiredError);
      expect((failure as UrlElicitationRequiredError).code).toBe(-32042);
      expect((failure as UrlElicitationRequiredError).elicitations).toEqual(SIGN_IN_PROMPT.elicitations);
      expect(
        kit.points('mcp.tool.duration').map((point) => [point.attributes['error.type'], histogramCount(point)]),
      ).toEqual([['sign_in_required', 1]]);
    });
  });
});
