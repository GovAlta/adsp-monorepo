import { UnauthorizedUserError } from '@abgov/adsp-service-sdk';
import { InvalidOperationError } from '@core-services/core-common';
import { Request, Response } from 'express';
import { Logger } from 'winston';
import { getMemberships } from './memberships';

describe('getMemberships', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const repositoryMock = { save: jest.fn(), delete: jest.fn(), find: jest.fn(), get: jest.fn() };
  const readerMock = { findMemberships: jest.fn() };

  const tenants = [
    { id: 'a', name: 'Tenant A', realm: 'realm-a', status: 'active' },
    { id: 'b', name: 'Tenant B', realm: 'realm-b', status: 'active' },
    { id: 'c', name: 'Tenant C', realm: 'realm-c', status: 'active' },
  ];
  const coreUser = { id: 'core-user', name: 'Tester', isCore: true, roles: [], token: { azp: 'tenant-admin-app' } };
  const gatewayUser = { ...coreUser, token: { azp: 'urn:ads:platform:tenant-metrics-gateway' } };
  const request = (user: unknown, query: Record<string, unknown> = {}) => ({ user, query }) as unknown as Request;

  beforeEach(() => {
    repositoryMock.find.mockReset();
    readerMock.findMemberships.mockReset();
    repositoryMock.find.mockResolvedValue(tenants);
  });

  it("returns the tenants where the caller is a member, with the caller's account and roles in each", async () => {
    readerMock.findMemberships.mockResolvedValueOnce({
      'realm-a': { userId: 'a-user', roles: ['urn:ads:platform:tenant-service:tenant-admin'] },
      'realm-c': { userId: 'c-user', roles: [] },
    });
    const res = { send: jest.fn() };
    const next = jest.fn();

    await getMemberships(loggerMock, repositoryMock, readerMock)(request(coreUser), res as unknown as Response, next);

    expect(repositoryMock.find).toHaveBeenCalledWith({ activeOnly: true });
    expect(readerMock.findMemberships).toHaveBeenCalledWith('core-user', ['realm-a', 'realm-b', 'realm-c'], undefined);
    expect(res.send).toHaveBeenCalledWith({
      results: [
        {
          id: 'urn:ads:platform:tenant-service:v2:/tenants/a',
          name: 'Tenant A',
          realm: 'realm-a',
          userId: 'a-user',
          roles: ['urn:ads:platform:tenant-service:tenant-admin'],
        },
        {
          id: 'urn:ads:platform:tenant-service:v2:/tenants/c',
          name: 'Tenant C',
          realm: 'realm-c',
          userId: 'c-user',
          roles: [],
        },
      ],
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('reuses the result for the same user', async () => {
    readerMock.findMemberships.mockResolvedValue({ 'realm-a': { userId: 'a-user', roles: [] } });
    const handler = getMemberships(loggerMock, repositoryMock, readerMock);

    for (let i = 0; i < 2; i++) {
      await handler(request(coreUser), { send: jest.fn() } as unknown as Response, jest.fn());
    }

    expect(readerMock.findMemberships).toHaveBeenCalledTimes(1);
  });

  it('reads the effective roles of the requested client, and caches them apart from the plain result', async () => {
    readerMock.findMemberships.mockResolvedValue({ 'realm-a': { userId: 'a-user', roles: [] } });
    const handler = getMemberships(loggerMock, repositoryMock, readerMock);
    const client = 'urn:ads:platform:tenant-metrics-gateway';

    await handler(request(coreUser, { client }), { send: jest.fn() } as unknown as Response, jest.fn());
    await handler(request(coreUser), { send: jest.fn() } as unknown as Response, jest.fn());
    await handler(request(coreUser, { client }), { send: jest.fn() } as unknown as Response, jest.fn());

    // One read with the client and one without; the third call is served from the cache.
    expect(readerMock.findMemberships.mock.calls.map(([, , clientId]) => clientId)).toStrictEqual([client, undefined]);
  });

  it.each([['tenant-metrics-viewer'], ['urn:ads:platform:x?y'], [['urn:ads:platform:a', 'urn:ads:platform:b']]])(
    'rejects a client that is not one ADSP client ID: %p',
    async (client) => {
      const next = jest.fn();

      await getMemberships(loggerMock, repositoryMock, readerMock)(
        request(coreUser, { client }),
        { send: jest.fn() } as unknown as Response,
        next,
      );

      expect(next).toHaveBeenCalledWith(expect.any(InvalidOperationError));
      expect(readerMock.findMemberships).not.toHaveBeenCalled();
    },
  );

  it('reads fresh memberships for callers of a cache skip client, and keeps the cache for others', async () => {
    readerMock.findMemberships.mockResolvedValue({ 'realm-a': { userId: 'a-user', roles: [] } });
    const handler = getMemberships(loggerMock, repositoryMock, readerMock, ['urn:ads:platform:tenant-metrics-gateway']);

    for (const user of [gatewayUser, gatewayUser, coreUser, coreUser]) {
      await handler(request(user), { send: jest.fn() } as unknown as Response, jest.fn());
    }

    // Both gateway calls read fresh; the first other call uses the result the second gateway call cached.
    expect(readerMock.findMemberships).toHaveBeenCalledTimes(2);
  });

  it('rejects tenant users', async () => {
    const tenantUser = { id: 'tenant-user', name: 'Tester', isCore: false, roles: [] };
    const next = jest.fn();

    await getMemberships(loggerMock, repositoryMock, readerMock)(
      request(tenantUser),
      { send: jest.fn() } as unknown as Response,
      next,
    );

    expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    expect(readerMock.findMemberships).not.toHaveBeenCalled();
  });
});
