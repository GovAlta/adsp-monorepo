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
import type { ServerSignIn } from './signIn/serverSignIn';
import type { CreationConfirmations } from './tenants/creationConfirmations';
import { createConfigurationSchemaTools } from './tools/registerConfigurationSchemaTool';
import { createServiceRolesTools } from './tools/registerServiceRolesTool';
import type { CallerSignIn } from './tools/types';

const mockGetAccessToken = getAccessToken as jest.Mock;
const mockGetDirectoryServiceUrl = getDirectoryServiceUrl as jest.Mock;
const mockGetServiceRoles = getServiceRoles as jest.Mock;
const mockGetSchemas = getServiceConfigurationSchemas as jest.Mock;
const mockGetServiceUrls = getServiceUrls as jest.Mock;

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
    signIn,
    tenantCreation: {
      confirmations: {} as CreationConfirmations,
      confirmUrl: 'https://mcp.example.test/tenants/confirm',
      environment: 'Dev',
    },
  };
}

async function callTool(options: CreateAdspMcpServerOptions, name: string, authInfo?: AuthInfo) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const send = clientTransport.send.bind(clientTransport);
  clientTransport.send = (message, sendOptions) => send(message, { ...sendOptions, authInfo });
  const client = new Client({ name: 'test-client', version: '0.0.1' });
  await Promise.all([
    createAdspMcpServer({ docsRoot: FIXTURE_DOCS_ROOT, ...options }).connect(serverTransport),
    client.connect(clientTransport),
  ]);
  try {
    return (await client.callTool({ name, arguments: {} })) as CallToolResult;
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
});

afterEach(() => {
  jest.resetAllMocks();
});

describe.each([
  ['list_service_roles', createServiceRolesTools('http')[0], mockGetServiceRoles],
  ['get_service_configuration_schema', createConfigurationSchemaTools('http')[0], mockGetSchemas],
] as const)('%s with a hosted caller', (name, tool, upstream) => {
  const caller: CallerSignIn = {
    directoryServiceUrl: 'https://directory.hosted.test',
    getCoreToken: jest.fn(),
    findCoreToken: jest.fn(),
    forgetCoreToken: jest.fn(),
  };

  it('calls nothing upstream and says tenant sign-in is not available yet', async () => {
    const result = await tool.handler({}, { caller });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(`${name} reads one of your tenants`);
    expect(upstream).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
    expect(caller.getCoreToken).not.toHaveBeenCalled();
  });

  it('never mentions the adsp-cli login, in its description or its answer', async () => {
    const result = await tool.handler({}, { caller });

    expect(tool.description).not.toContain('adsp-cli login');
    expect(textOf(result)).not.toContain('adsp-cli login');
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
