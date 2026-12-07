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
  HttpRequestError: MockHttpRequestError,
  ServiceNotInDirectoryError: MockServiceNotInDirectoryError,
}));

jest.mock('./tenants', () => ({ fetchActiveTenants: jest.fn() }));

import { CallToolResult, UrlElicitationRequiredError } from '@modelcontextprotocol/sdk/types.js';
import { createMetricsTestKit, MetricsTestKit } from '../fixtures/metricsTestKit';
import { installMetrics } from '../metrics';
import { CoreEmailUnverifiedError, NotATenantRealmError, TenantSignInRejectedError } from '../signIn/serverSignIn';
import { StoreUnavailableError } from '../signIn/store';
import { callWithTenantToken } from './tenantToken';
import { fetchActiveTenants } from './tenants';
import type { CallerSignIn } from './types';

const mockFetchActiveTenants = fetchActiveTenants as jest.Mock;

const TOOL = 'test_tool';
const AUTOTEST = { id: 'tenant-1', name: 'Autotest', realm: 'realm-1' };
const OK: CallToolResult = { content: [{ type: 'text', text: 'ok' }] };

const textOf = (result: CallToolResult) => (result.content[0] as { type: 'text'; text: string }).text;

describe('callWithTenantToken', () => {
  let caller: jest.Mocked<CallerSignIn>;
  let call: jest.Mock;

  beforeEach(() => {
    caller = {
      directoryServiceUrl: 'https://directory.test',
      getCoreToken: jest.fn().mockResolvedValue({
        accessToken: 'core-token',
        email: 'dev@example.test',
        emailVerified: true,
      }),
      findCoreToken: jest.fn(),
      forgetCoreToken: jest.fn(),
      getTenantToken: jest.fn().mockResolvedValue({ accessToken: 'tenant-token' }),
      forgetTenantToken: jest.fn(),
    };
    call = jest.fn().mockResolvedValue(OK);
    mockFetchActiveTenants.mockResolvedValue([AUTOTEST]);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('matches a tenant name case-insensitively and calls with its tenant token', async () => {
    const result = await callWithTenantToken(TOOL, caller, 'AUTOTEST', call);

    expect(result).toBe(OK);
    expect(caller.getTenantToken).toHaveBeenCalledWith('realm-1');
    expect(call).toHaveBeenCalledWith('tenant-token');
  });

  it('matches a tenant by its realm', async () => {
    await callWithTenantToken(TOOL, caller, 'realm-1', call);

    expect(caller.getTenantToken).toHaveBeenCalledWith('realm-1');
  });

  it('echoes an unknown tenant back quoted and cut short', async () => {
    const result = await callWithTenantToken(TOOL, caller, `/${'x'.repeat(100)}`, call);

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(JSON.stringify(`/${'x'.repeat(63)}`));
    expect(textOf(result)).not.toContain('x'.repeat(64));
    expect(call).not.toHaveBeenCalled();
  });

  describe('failures while resolving the tenant', () => {
    it('reports an unverified core email', async () => {
      caller.getCoreToken.mockRejectedValue(new CoreEmailUnverifiedError());

      const result = await callWithTenantToken(TOOL, caller, 'Autotest', call);

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('no verified email');
    });

    it('treats a core token without an email as unverified', async () => {
      caller.getCoreToken.mockResolvedValue({ accessToken: 'core-token' });

      const result = await callWithTenantToken(TOOL, caller, 'Autotest', call);

      expect(textOf(result)).toContain('no verified email');
      expect(mockFetchActiveTenants).not.toHaveBeenCalled();
    });

    it('passes a sign-in prompt on', async () => {
      const prompt = new UrlElicitationRequiredError([], 'Sign-in required.');
      caller.getCoreToken.mockRejectedValue(prompt);

      await expect(callWithTenantToken(TOOL, caller, 'Autotest', call)).rejects.toBe(prompt);
    });

    it('quotes the argument as the label, since no tenant was resolved', async () => {
      mockFetchActiveTenants.mockRejectedValue(new MockHttpRequestError(403, 'forbidden'));

      const result = await callWithTenantToken(TOOL, caller, 'Autotest', call);

      expect(textOf(result)).toContain('"Autotest"');
    });
  });

  describe('failures while calling upstream', () => {
    it('explains that the core realm is not a tenant', async () => {
      caller.getTenantToken.mockRejectedValue(new NotATenantRealmError('core'));

      const result = await callWithTenantToken(TOOL, caller, 'Autotest', call);

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('Autotest is the ADSP core realm');
    });

    it.each([
      [new StoreUnavailableError(), 'sign-in store is unavailable'],
      [new MockServiceNotInDirectoryError('missing'), "can't find a service"],
      [new MockHttpRequestError(403, 'forbidden'), 'refused to let you read this from Autotest (403)'],
      [new MockHttpRequestError(503, 'unavailable'), 'returned an error (503)'],
      [new MockHttpRequestError(404, 'not found'), 'Request failed with status 404.'],
      [new TypeError('fetch failed'), 'Could not reach the ADSP platform'],
      [new Error('boom'), `${TOOL} failed. Try again shortly.`],
    ])('describes %p', async (error, text) => {
      call.mockRejectedValue(error);

      const result = await callWithTenantToken(TOOL, caller, 'Autotest', call);

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(text);
      expect(caller.forgetTenantToken).not.toHaveBeenCalled();
      expect(caller.forgetCoreToken).not.toHaveBeenCalled();
    });

    it('forgets the tenant token and asks to sign in again on a 401', async () => {
      call.mockRejectedValue(new MockHttpRequestError(401, 'unauthorized'));

      const result = await callWithTenantToken(TOOL, caller, 'Autotest', call);

      expect(caller.forgetTenantToken).toHaveBeenCalledWith('realm-1');
      expect(textOf(result)).toContain(`Call ${TOOL} again`);
    });

    it('passes a sign-in prompt on', async () => {
      const prompt = new UrlElicitationRequiredError([], 'Sign-in required.');
      caller.getTenantToken.mockRejectedValue(prompt);

      await expect(callWithTenantToken(TOOL, caller, 'Autotest', call)).rejects.toBe(prompt);
    });
  });

  describe('metrics', () => {
    let kit: MetricsTestKit;
    let uninstall: () => void;

    const upstreamErrors = () =>
      kit.points('mcp.live_tool.upstream.errors').map(({ attributes, value }) => ({ attributes, value }));

    beforeEach(() => {
      kit = createMetricsTestKit();
      ({ uninstall } = installMetrics(kit.provider));
    });

    afterEach(async () => {
      uninstall();
      await kit.shutdown();
    });

    it('counts a rejected tenant sign-in as sign_in_rejected', async () => {
      caller.getTenantToken.mockRejectedValue(new TenantSignInRejectedError('realm-1', 'not-tenant-admin'));

      const result = await callWithTenantToken(TOOL, caller, 'Autotest', call);
      await kit.collect();

      expect(textOf(result)).toContain('not a tenant admin of Autotest');
      expect(upstreamErrors()).toEqual([
        { attributes: { 'mcp.tool.name': TOOL, 'error.type': 'sign_in_rejected' }, value: 1 },
      ]);
    });

    it('counts an upstream failure by its type', async () => {
      call.mockRejectedValue(new MockHttpRequestError(503, 'unavailable'));

      await callWithTenantToken(TOOL, caller, 'Autotest', call);
      await kit.collect();

      expect(upstreamErrors()).toEqual([{ attributes: { 'mcp.tool.name': TOOL, 'error.type': 'http_5xx' }, value: 1 }]);
    });

    it('counts nothing on success', async () => {
      await callWithTenantToken(TOOL, caller, 'Autotest', call);
      await kit.collect();

      expect(upstreamErrors()).toEqual([]);
    });
  });
});
