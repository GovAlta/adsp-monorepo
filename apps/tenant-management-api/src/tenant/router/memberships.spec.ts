import { UnauthorizedUserError } from '@abgov/adsp-service-sdk';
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
  const coreUser = { id: 'core-user', name: 'Tester', isCore: true, roles: [] };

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

    await getMemberships(loggerMock, repositoryMock, readerMock)(
      { user: coreUser } as unknown as Request,
      res as unknown as Response,
      next,
    );

    expect(repositoryMock.find).toHaveBeenCalledWith({ activeOnly: true });
    expect(readerMock.findMemberships).toHaveBeenCalledWith('core-user', ['realm-a', 'realm-b', 'realm-c']);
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
      await handler({ user: coreUser } as unknown as Request, { send: jest.fn() } as unknown as Response, jest.fn());
    }

    expect(readerMock.findMemberships).toHaveBeenCalledTimes(1);
  });

  it('rejects tenant users', async () => {
    const tenantUser = { id: 'tenant-user', name: 'Tester', isCore: false, roles: [] };
    const next = jest.fn();

    await getMemberships(loggerMock, repositoryMock, readerMock)(
      { user: tenantUser } as unknown as Request,
      { send: jest.fn() } as unknown as Response,
      next,
    );

    expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedUserError));
    expect(readerMock.findMemberships).not.toHaveBeenCalled();
  });
});
