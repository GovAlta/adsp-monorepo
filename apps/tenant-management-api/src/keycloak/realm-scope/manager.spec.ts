import { NotFoundError } from '@core-services/core-common';
import type KeycloakAdminClient from '@keycloak/keycloak-admin-client';
import { Logger } from 'winston';
import { createScopeManager } from './manager';
import { ScopeDefinition } from './types';

describe('createScopeManager', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn() } as unknown as Logger;

  const kc = {
    clients: {
      find: jest.fn(),
      listRoles: jest.fn(),
      findRole: jest.fn(),
      listOptionalClientScopes: jest.fn(),
      addOptionalClientScope: jest.fn(),
      delOptionalClientScope: jest.fn(),
    },
    clientScopes: {
      findOneByName: jest.fn(),
      create: jest.fn(),
      del: jest.fn(),
      listClientScopeMappings: jest.fn(),
      addClientScopeMappings: jest.fn(),
      listRealmScopeMappings: jest.fn(),
      addRealmScopeMappings: jest.fn(),
    },
    roles: { findOneByName: jest.fn() },
  };
  const createSetupClient = jest.fn(() => Promise.resolve(kc as unknown as KeycloakAdminClient));
  const manager = createScopeManager(loggerMock, createSetupClient);

  const clientsById: Record<string, { id: string }> = {
    'tenant-realm-admin': { id: 'admin-123' },
    'abc-realm': { id: 'abc-realm-123' },
    'core-realm': { id: 'core-realm-123' },
  };

  const definition: ScopeDefinition = {
    name: 'realm-abc',
    attachTo: 'tenant-realm-admin',
    clientRoles: [{ client: 'abc-realm', roles: '*' }],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    kc.clients.find.mockImplementation(({ clientId }) =>
      Promise.resolve(clientsById[clientId] ? [clientsById[clientId]] : []),
    );
    kc.clients.listOptionalClientScopes.mockResolvedValue([]);
    kc.clientScopes.listClientScopeMappings.mockResolvedValue([]);
    kc.clientScopes.listRealmScopeMappings.mockResolvedValue([]);
  });

  describe('ensure', () => {
    it('creates the scope, maps every role of the client and attaches it as optional', async () => {
      kc.clientScopes.findOneByName.mockResolvedValueOnce(undefined);
      kc.clientScopes.create.mockResolvedValueOnce({ id: 'scope-123' });
      kc.clients.listRoles.mockResolvedValueOnce([
        { id: 'manage-realm-id', name: 'manage-realm', description: 'ignored' },
        { id: 'view-users-id', name: 'view-users' },
      ]);

      await manager.ensure(definition);

      expect(kc.clientScopes.create).toHaveBeenCalledWith(
        expect.objectContaining({ realm: 'master', name: 'realm-abc', protocol: 'openid-connect' }),
      );
      expect(kc.clients.listRoles).toHaveBeenCalledWith({ realm: 'master', id: 'abc-realm-123' });
      expect(kc.clientScopes.addClientScopeMappings).toHaveBeenCalledWith(
        { realm: 'master', id: 'scope-123', client: 'abc-realm-123' },
        [
          { id: 'manage-realm-id', name: 'manage-realm' },
          { id: 'view-users-id', name: 'view-users' },
        ],
      );
      expect(kc.clients.addOptionalClientScope).toHaveBeenCalledWith({
        realm: 'master',
        id: 'admin-123',
        clientScopeId: 'scope-123',
      });
    });

    it('does nothing for a complete scope', async () => {
      kc.clientScopes.findOneByName.mockResolvedValueOnce({ id: 'scope-123' });
      kc.clients.listRoles.mockResolvedValueOnce([{ id: 'manage-realm-id', name: 'manage-realm' }]);
      kc.clientScopes.listClientScopeMappings.mockResolvedValueOnce([{ id: 'manage-realm-id', name: 'manage-realm' }]);
      kc.clients.listOptionalClientScopes.mockResolvedValueOnce([{ id: 'scope-123' }]);

      await manager.ensure(definition);

      expect(kc.clientScopes.create).not.toHaveBeenCalled();
      expect(kc.clientScopes.addClientScopeMappings).not.toHaveBeenCalled();
      expect(kc.clients.addOptionalClientScope).not.toHaveBeenCalled();
    });

    it('adds only the missing named client roles and realm roles', async () => {
      kc.clientScopes.findOneByName.mockResolvedValueOnce({ id: 'scope-123' });
      kc.clients.findRole.mockImplementation(({ roleName }) =>
        Promise.resolve(roleName === 'gone' ? null : { id: `${roleName}-id`, name: roleName }),
      );
      kc.clientScopes.listClientScopeMappings.mockResolvedValueOnce([{ id: 'view-users-id', name: 'view-users' }]);
      kc.roles.findOneByName.mockResolvedValueOnce({ id: 'create-realm-id', name: 'create-realm' });

      await manager.ensure({
        name: 'tenant-realm-admin-base',
        attachTo: 'tenant-realm-admin',
        clientRoles: [{ client: 'core-realm', roles: ['view-users', 'manage-clients', 'gone'] }],
        realmRoles: ['create-realm'],
      });

      expect(kc.clientScopes.addClientScopeMappings).toHaveBeenCalledWith(
        { realm: 'master', id: 'scope-123', client: 'core-realm-123' },
        [{ id: 'manage-clients-id', name: 'manage-clients' }],
      );
      expect(kc.roles.findOneByName).toHaveBeenCalledWith({ realm: 'master', name: 'create-realm' });
      expect(kc.clientScopes.addRealmScopeMappings).toHaveBeenCalledWith({ realm: 'master', id: 'scope-123' }, [
        { id: 'create-realm-id', name: 'create-realm' },
      ]);
    });

    it('uses the scope another replica created first', async () => {
      kc.clientScopes.findOneByName.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ id: 'scope-456' });
      kc.clientScopes.create.mockRejectedValueOnce(Object.assign(new Error('Conflict'), { response: { status: 409 } }));
      kc.clients.listRoles.mockResolvedValueOnce([]);

      await manager.ensure(definition);

      expect(kc.clients.addOptionalClientScope).toHaveBeenCalledWith(
        expect.objectContaining({ clientScopeId: 'scope-456' }),
      );
    });

    it('rethrows other create errors', async () => {
      kc.clientScopes.findOneByName.mockResolvedValueOnce(undefined);
      kc.clientScopes.create.mockRejectedValueOnce(
        Object.assign(new Error('Forbidden'), { response: { status: 403 } }),
      );

      await expect(manager.ensure(definition)).rejects.toThrow('Forbidden');
    });

    it('throws NotFoundError for a missing role client without creating the scope', async () => {
      kc.clientScopes.findOneByName.mockResolvedValue(undefined);

      await expect(
        manager.ensure({ ...definition, clientRoles: [{ client: 'gone-realm', roles: '*' }] }),
      ).rejects.toThrow(NotFoundError);
      expect(kc.clientScopes.create).not.toHaveBeenCalled();
      expect(kc.clients.addOptionalClientScope).not.toHaveBeenCalled();
    });

    it('throws NotFoundError for a missing attach client', async () => {
      await expect(manager.ensure({ ...definition, attachTo: 'missing' })).rejects.toThrow(NotFoundError);
      expect(kc.clientScopes.create).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('deletes the scopes', async () => {
      kc.clientScopes.findOneByName
        .mockResolvedValueOnce({ id: 'scope-123' })
        .mockResolvedValueOnce({ id: 'scope-456' });

      await manager.remove(definition, { name: 'other' });

      expect(kc.clientScopes.del).toHaveBeenCalledWith({ realm: 'master', id: 'scope-123' });
      expect(kc.clientScopes.del).toHaveBeenCalledWith({ realm: 'master', id: 'scope-456' });
    });

    it('skips a missing scope', async () => {
      kc.clientScopes.findOneByName.mockResolvedValueOnce(undefined);

      await manager.remove(definition);

      expect(kc.clientScopes.del).not.toHaveBeenCalled();
    });
  });
});
