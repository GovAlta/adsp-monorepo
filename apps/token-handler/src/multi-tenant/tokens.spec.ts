import { adspId } from '@abgov/adsp-service-sdk';
import { UnauthorizedError } from '@core-services/core-common';
import axios from 'axios';
import { Request } from 'express';
import { Strategy } from 'passport-openidconnect';
import { Logger } from 'winston';

import { AuthenticationClient } from '../token/model';
import { UserSessionData } from '../token/types';
import { getTokenSet, saveTokenSet } from './session';
import { getStrategy, refreshTokenSet } from './tokens';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('multi-tenant tokens', () => {
  const accessServiceUrl = new URL('https://access.example.ca');
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const otherTenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/other`;
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn() } as unknown as Logger;
  const credentials = {
    realm: 'test-realm',
    clientId: 'client-123',
    clientSecret: 'secret',
    registrationUrl: 'https://access.example.ca/registration',
    registrationToken: 'registration-token',
  };

  const createClient = (clientCredentials = credentials) =>
    ({
      id: 'test',
      idpHint: 'core',
      verify: jest.fn(),
      getCredentials: jest.fn(async () => clientCredentials),
    }) as unknown as AuthenticationClient;

  beforeEach(() => {
    axiosMock.post.mockReset();
  });

  describe('getStrategy', () => {
    it('can create a strategy for the registration of the client and reuse it', async () => {
      const client = createClient();

      const strategy = await getStrategy(accessServiceUrl, client);

      expect(strategy).toBeInstanceOf(Strategy);
      expect(await getStrategy(accessServiceUrl, client)).toBe(strategy);
    });

    it('can create a new strategy when the client is registered again', async () => {
      const client = createClient();
      const strategy = await getStrategy(accessServiceUrl, client);

      jest.mocked(client.getCredentials).mockResolvedValueOnce({ ...credentials, clientId: 'client-456' });

      expect(await getStrategy(accessServiceUrl, client)).not.toBe(strategy);
    });

    it('can throw for a client that is not registered', async () => {
      await expect(getStrategy(accessServiceUrl, createClient(null))).rejects.toThrow(
        'Cannot use client to authenticate before registration.',
      );
    });
  });

  describe('refreshTokenSet', () => {
    const tokenSet = { id: 'tester', tenantId, refreshToken: 'refresh', idToken: 'id-token' } as UserSessionData;
    const otherTokenSet = { id: 'tester', tenantId: otherTenantId, refreshToken: 'other' } as UserSessionData;

    const createRequest = () => {
      const req = { sessionID: 'session-1', session: {} } as unknown as Request;
      saveTokenSet(req, tokenSet);
      saveTokenSet(req, otherTokenSet);
      return req;
    };

    it("can refresh the tenant's tokens and keep the other tenants' tokens", async () => {
      axiosMock.post.mockResolvedValueOnce({
        data: { access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 300, refresh_expires_in: 1800 },
      });
      const req = createRequest();

      const token = await refreshTokenSet(accessServiceUrl, loggerMock, createClient(), req, tokenSet);

      expect(token).toBe('new-access');
      expect(getTokenSet(req, tenantId)).toMatchObject({ accessToken: 'new-access', idToken: 'id-token' });
      expect(getTokenSet(req, otherTenantId)?.refreshToken).toBe('other');
      expect(axiosMock.post).toHaveBeenCalledWith(
        'https://access.example.ca/auth/realms/test-realm/protocol/openid-connect/token',
        expect.stringContaining('grant_type=refresh_token'),
        expect.any(Object),
      );
    });

    it('can share one refresh between concurrent requests of a session', async () => {
      axiosMock.post.mockResolvedValueOnce({
        data: { access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 300, refresh_expires_in: 1800 },
      });
      const client = createClient();

      const tokens = await Promise.all([
        refreshTokenSet(accessServiceUrl, loggerMock, client, createRequest(), tokenSet),
        refreshTokenSet(accessServiceUrl, loggerMock, client, createRequest(), tokenSet),
      ]);

      expect(tokens).toEqual(['new-access', 'new-access']);
      expect(axiosMock.post).toHaveBeenCalledTimes(1);
    });

    it("can drop only the tenant's tokens and throw unauthorized when the refresh fails", async () => {
      axiosMock.post.mockRejectedValueOnce(new Error('invalid_grant'));
      const req = createRequest();

      await expect(refreshTokenSet(accessServiceUrl, loggerMock, createClient(), req, tokenSet)).rejects.toThrow(
        UnauthorizedError,
      );
      expect(getTokenSet(req, tenantId)).toBeUndefined();
      expect(getTokenSet(req, otherTenantId)).toBeTruthy();
    });
  });
});
