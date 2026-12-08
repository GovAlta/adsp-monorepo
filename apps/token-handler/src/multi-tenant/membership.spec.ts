import { adspId, ServiceDirectory } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import { Request } from 'express';
import { Logger } from 'winston';

import { ClientCredentialRepository } from '../token/repository';
import { UserSessionData } from '../token/types';
import { CORE_REALM_ID } from './core';
import { checkMembership, isLinkedAccount } from './membership';
import { getTokenSet, saveTokenSet } from './session';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('multi-tenant membership check', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/my-tenant-id`;
  const otherTenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/other-tenant-id`;
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn() } as unknown as Logger;
  const directoryMock = {
    getServiceUrl: jest.fn(async () => new URL('https://tenant-service.example.ca/api/tenant/v2')),
    getResourceUrl: jest.fn(),
  } as unknown as ServiceDirectory;
  const coreRealmRepository = {
    get: jest.fn(async () => ({ realm: 'core', clientId: 'core-client', clientSecret: 'secret' })),
    save: jest.fn(),
  } as unknown as ClientCredentialRepository;
  const options = {
    accessServiceUrl: new URL('https://access.example.ca'),
    coreRealmRepository,
    directory: directoryMock,
    logger: loggerMock,
  };

  const coreTokenSet = (exp = Date.now() / 1000 + 300) =>
    ({
      id: 'user-1',
      tenantId: CORE_REALM_ID,
      isCore: true,
      accessToken: 'core-access-token',
      refreshToken: 'core-refresh-token',
      exp,
      refreshExp: Date.now() / 1000 + 1800,
      authenticatedBy: 'workspace',
    }) as UserSessionData;

  const createRequest = (tokenSet?: UserSessionData) => {
    const req = { sessionID: 'session-1', session: {} } as unknown as Request;
    if (tokenSet) {
      saveTokenSet(req, tokenSet);
    }
    return req;
  };

  const memberOf = (...tenantIds: string[]) => ({
    data: { results: tenantIds.map((id) => ({ id, name: 'Tenant', realm: 'realm', userId: `${id}-user`, roles: [] })) },
  });

  beforeEach(() => {
    axiosMock.get.mockReset();
    axiosMock.post.mockReset();
  });

  describe('isLinkedAccount', () => {
    it("is true for the core user's linked account in the tenant", async () => {
      axiosMock.get.mockResolvedValueOnce(memberOf(tenantId.toString()));
      const req = createRequest(coreTokenSet());
      await checkMembership(req, tenantId, options);

      expect(isLinkedAccount(req, tenantId, `${tenantId}-user`)).toBe(true);
    });

    it('is false for another account in the tenant', async () => {
      axiosMock.get.mockResolvedValueOnce(memberOf(tenantId.toString()));
      const req = createRequest(coreTokenSet());
      await checkMembership(req, tenantId, options);

      expect(isLinkedAccount(req, tenantId, 'someone-else')).toBe(false);
    });

    it('is false for a tenant whose membership was not checked', () => {
      expect(isLinkedAccount(createRequest(coreTokenSet()), tenantId, `${tenantId}-user`)).toBe(false);
    });

    it('is true for a session without a core realm sign in, which is not checked', () => {
      expect(isLinkedAccount(createRequest(), tenantId, 'anyone')).toBe(true);
    });
  });

  it('skips the check for a session without a core realm sign in', async () => {
    expect(await checkMembership(createRequest(), tenantId, options)).toBe('skipped');
    expect(axiosMock.get).not.toHaveBeenCalled();
  });

  it("returns member for a tenant in the user's memberships, read with the core realm token", async () => {
    axiosMock.get.mockResolvedValueOnce(memberOf(tenantId.toString()));

    expect(await checkMembership(createRequest(coreTokenSet()), tenantId, options)).toBe('member');
    expect(axiosMock.get).toHaveBeenCalledWith('https://tenant-service.example.ca/api/tenant/v2/memberships', {
      headers: { Authorization: 'Bearer core-access-token' },
    });
  });

  it("returns not_member for a tenant that isn't in the user's memberships", async () => {
    axiosMock.get.mockResolvedValueOnce(memberOf(otherTenantId.toString()));

    expect(await checkMembership(createRequest(coreTokenSet()), tenantId, options)).toBe('not_member');
  });

  it('returns membership_unavailable and keeps the session when tenant-service fails', async () => {
    axiosMock.get.mockRejectedValueOnce(new Error('Request failed with status code 401'));
    const req = createRequest(coreTokenSet());

    expect(await checkMembership(req, tenantId, options)).toBe('membership_unavailable');
    expect(getTokenSet(req, CORE_REALM_ID)).toBeTruthy();
    expect(loggerMock.warn).toHaveBeenCalled();
  });

  it('reuses the memberships of the session for 5 minutes', async () => {
    axiosMock.get.mockResolvedValueOnce(memberOf(tenantId.toString()));
    const req = createRequest(coreTokenSet());

    await checkMembership(req, tenantId, options);
    expect(await checkMembership(req, otherTenantId, options)).toBe('not_member');
    expect(axiosMock.get).toHaveBeenCalledTimes(1);
  });

  it('reads the memberships again after a failure', async () => {
    axiosMock.get.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(memberOf(tenantId.toString()));
    const req = createRequest(coreTokenSet());

    await checkMembership(req, tenantId, options);
    expect(await checkMembership(req, tenantId, options)).toBe('member');
  });

  it('refreshes the core realm tokens first when they have expired', async () => {
    axiosMock.post.mockResolvedValueOnce({
      data: {
        access_token: 'new-core-access',
        refresh_token: 'new-refresh',
        expires_in: 300,
        refresh_expires_in: 1800,
      },
    });
    axiosMock.get.mockResolvedValueOnce(memberOf(tenantId.toString()));

    expect(await checkMembership(createRequest(coreTokenSet(Date.now() / 1000 - 10)), tenantId, options)).toBe(
      'member',
    );
    expect(axiosMock.post).toHaveBeenCalledWith(
      'https://access.example.ca/auth/realms/core/protocol/openid-connect/token',
      expect.stringContaining('grant_type=refresh_token'),
      expect.any(Object),
    );
    expect(axiosMock.get).toHaveBeenCalledWith(expect.any(String), {
      headers: { Authorization: 'Bearer new-core-access' },
    });
  });

  it('returns session_expired when the core realm tokens cannot be refreshed', async () => {
    axiosMock.post.mockRejectedValueOnce(new Error('invalid_grant'));

    expect(await checkMembership(createRequest(coreTokenSet(Date.now() / 1000 - 10)), tenantId, options)).toBe(
      'session_expired',
    );
    expect(axiosMock.get).not.toHaveBeenCalled();
  });
});
