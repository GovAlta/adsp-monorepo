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

import { CallToolResult, UrlElicitationRequiredError } from '@modelcontextprotocol/sdk/types.js';
import { sign } from 'jsonwebtoken';
import type { TenantServiceClient } from '../tenants/tenantService';
import { createCreateTenantTools } from './registerCreateTenantTool';
import type { CallerSignIn, CallerTenantCreation } from './types';

const CONFIRM_URL = `https://mcp.example.test/tenants/confirm?state=${'s'.repeat(43)}`;

const tokenWithRoles = (roles: string[]) => sign({ sub: 'user-1', realm_access: { roles } }, 'test-secret');

let tenants: jest.Mocked<TenantServiceClient>;
let tenantCreation: jest.Mocked<CallerTenantCreation>;
let caller: jest.Mocked<CallerSignIn>;
const [createTenant] = createCreateTenantTools(() => tenants);

function textOf(result: CallToolResult): string {
  return (result.content[0] as { type: 'text'; text: string }).text;
}

const call = (args: Record<string, unknown>, withCaller: CallerSignIn | undefined = caller) =>
  createTenant.handler(args, { caller: withCaller }) as Promise<CallToolResult>;

beforeEach(() => {
  tenants = {
    isNameFree: jest.fn().mockResolvedValue(true),
    create: jest.fn(),
    get: jest.fn(),
    getCreationLimit: jest.fn().mockResolvedValue({ limit: 1, used: 0, remaining: 1 }),
  };
  tenantCreation = {
    environment: 'UAT',
    openConfirmation: jest.fn().mockResolvedValue({ url: CONFIRM_URL, elicitationId: 'elicitation-1' }),
    findCreated: jest.fn().mockResolvedValue(undefined),
    forgetCreated: jest.fn(),
  };
  caller = {
    directoryServiceUrl: 'https://directory.example.test',
    getCoreToken: jest.fn().mockResolvedValue({ accessToken: tokenWithRoles(['beta-tester']) }),
    findCoreToken: jest.fn().mockResolvedValue({ accessToken: tokenWithRoles(['beta-tester']) }),
    forgetCoreToken: jest.fn(),
    getTenantToken: jest.fn(),
    forgetTenantToken: jest.fn(),
    tenantCreation,
  };
});

afterEach(() => {
  jest.resetAllMocks();
});

describe('create_tenant', () => {
  it('declares a write that deletes nothing, is not idempotent, and reaches the platform', () => {
    expect(createTenant.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(createTenant.inputSchema).toEqual({
      type: 'object',
      properties: { name: expect.objectContaining({ type: 'string' }) },
      required: ['name'],
    });
  });

  it('is only available on the hosted server', async () => {
    const result = (await createTenant.handler({ name: 'Child Care' }, {})) as CallToolResult;

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('hosted');
  });

  it('rejects an invalid name with the reason, before any lookup or sign-in', async () => {
    const result = await call({ name: 'Child Care Test' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Don't use Dev, UAT, Test or Prod");
    expect(tenants.isNameFree).not.toHaveBeenCalled();
    expect(caller.findCoreToken).not.toHaveBeenCalled();
  });

  it('rejects a taken name before any sign-in or confirmation', async () => {
    tenants.isNameFree.mockResolvedValue(false);

    const result = await call({ name: 'Child Care' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('already used');
    expect(caller.findCoreToken).not.toHaveBeenCalled();
    expect(tenantCreation.openConfirmation).not.toHaveBeenCalled();
  });

  it('goes straight to the confirmation when the server has no sign-in for the caller yet', async () => {
    caller.findCoreToken.mockResolvedValue(undefined);

    const failure = await call({ name: 'Child Care' }).catch((err) => err);

    expect(failure).toBeInstanceOf(UrlElicitationRequiredError);
    expect(failure.elicitations).toEqual([expect.objectContaining({ url: CONFIRM_URL })]);
    expect(caller.getCoreToken).not.toHaveBeenCalled();
  });

  it('says what role is missing and how to get it, and opens no confirmation', async () => {
    caller.findCoreToken.mockResolvedValue({ accessToken: tokenWithRoles(['offline_access']) });

    const result = await call({ name: 'Child Care' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('beta-tester');
    expect(textOf(result)).toContain('ADSP team');
    expect(tenantCreation.openConfirmation).not.toHaveBeenCalled();
  });

  it('asks the caller to confirm in the browser, with one URL elicitation whose link is also in the message', async () => {
    const failure = await call({ name: '  Child Care ' }).catch((err) => err);

    expect(failure).toBeInstanceOf(UrlElicitationRequiredError);
    expect(failure.code).toBe(-32042);
    expect(failure.elicitations).toEqual([
      { mode: 'url', elicitationId: 'elicitation-1', url: CONFIRM_URL, message: expect.stringContaining('Child Care') },
    ]);
    expect(failure.message).toContain(CONFIRM_URL);
    expect(tenantCreation.openConfirmation).toHaveBeenCalledWith('Child Care');
    expect(tenants.create).not.toHaveBeenCalled();
  });

  it('lets a tenant-service-admin through the role check', async () => {
    caller.findCoreToken.mockResolvedValue({ accessToken: tokenWithRoles(['tenant-service-admin']) });

    await expect(call({ name: 'Child Care' })).rejects.toBeInstanceOf(UrlElicitationRequiredError);
  });

  describe('creation limit', () => {
    it('refuses before the confirmation when the signed-in caller has no tenants left', async () => {
      tenants.getCreationLimit.mockResolvedValue({ limit: 2, used: 2, remaining: 0 });

      const result = await call({ name: 'Child Care' });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain('limit of 2 tenants');
      expect(textOf(result)).toContain('ADSP team');
      expect(tenantCreation.openConfirmation).not.toHaveBeenCalled();
    });

    it('checks the limit with the caller token', async () => {
      const accessToken = tokenWithRoles(['beta-tester']);
      caller.findCoreToken.mockResolvedValue({ accessToken });

      await call({ name: 'Child Care' }).catch(() => undefined);

      expect(tenants.getCreationLimit).toHaveBeenCalledWith(accessToken);
    });

    it.each([
      ['a tenant left', { limit: 2, used: 1, remaining: 1 }],
      ['no limit, for a tenant-service-admin', { limit: null, used: 5, remaining: null }],
      ['an unknown limit, from an older tenant-service', undefined],
    ])('opens the confirmation with %s', async (_, limit) => {
      tenants.getCreationLimit.mockResolvedValue(limit);

      await expect(call({ name: 'Child Care' })).rejects.toBeInstanceOf(UrlElicitationRequiredError);
    });

    it('leaves the check to the confirmation page when the server has no sign-in for the caller yet', async () => {
      caller.findCoreToken.mockResolvedValue(undefined);

      await expect(call({ name: 'Child Care' })).rejects.toBeInstanceOf(UrlElicitationRequiredError);
      expect(tenants.getCreationLimit).not.toHaveBeenCalled();
    });

    it('drops a rejected token so the next call asks the caller to sign in again', async () => {
      tenants.getCreationLimit.mockRejectedValue(new MockHttpRequestError(401, 'unauthorized'));

      const result = await call({ name: 'Child Care' });

      expect(result.isError).toBe(true);
      expect(caller.forgetCoreToken).toHaveBeenCalled();
      expect(tenantCreation.openConfirmation).not.toHaveBeenCalled();
    });
  });

  describe('after the caller created the tenant', () => {
    beforeEach(() => tenantCreation.findCreated.mockResolvedValue('tenant-1'));

    it('reports provisioning without looking the name up again', async () => {
      tenants.get.mockResolvedValue({ id: 'tenant-1', name: 'Child Care', status: 'provisioning' });

      const result = await call({ name: 'Child Care' });

      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toEqual({
        status: 'provisioning',
        tenant: { id: 'tenant-1', name: 'Child Care' },
      });
      expect(textOf(result)).toContain('call create_tenant again');
      expect(tenants.isNameFree).not.toHaveBeenCalled();
      expect(tenantCreation.openConfirmation).not.toHaveBeenCalled();
    });

    it('reports the realm once the tenant is active', async () => {
      tenants.get.mockResolvedValue({ id: 'tenant-1', name: 'Child Care', realm: 'f00d', status: 'active' });

      const result = await call({ name: 'Child Care' });

      expect(result.structuredContent).toEqual({
        status: 'active',
        tenant: { id: 'tenant-1', name: 'Child Care', realm: 'f00d' },
      });
      expect(textOf(result)).toContain('f00d');
    });

    it('reports a rolled-back tenant as failed', async () => {
      tenants.get.mockResolvedValue(undefined);

      const result = await call({ name: 'Child Care' });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toEqual({ status: 'failed', tenant: { id: 'tenant-1', name: 'Child Care' } });
      expect(textOf(result)).toContain('rolled back');
    });

    it('forgets a rolled-back tenant, so the next call can ask to create it again', async () => {
      tenants.get.mockResolvedValue(undefined);

      await call({ name: 'Child Care' });

      expect(tenantCreation.forgetCreated).toHaveBeenCalledWith('Child Care');
    });

    it('drops a rejected token so the next call asks the caller to sign in again', async () => {
      tenants.get.mockRejectedValue(new MockHttpRequestError(401, 'unauthorized'));

      const result = await call({ name: 'Child Care' });

      expect(result.isError).toBe(true);
      expect(caller.forgetCoreToken).toHaveBeenCalled();
    });
  });

  it.each([
    [new MockHttpRequestError(503, 'down'), 'outage'],
    [new MockServiceNotInDirectoryError(), 'directory'],
    [new TypeError('fetch failed'), 'reach'],
  ])('explains a failed name lookup (%p)', async (error, text) => {
    tenants.isNameFree.mockRejectedValue(error);

    const result = await call({ name: 'Child Care' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(text);
  });
});
