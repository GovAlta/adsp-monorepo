import type KeycloakAdminClient from '@keycloak/keycloak-admin-client';
import { Logger } from 'winston';
import { createMembershipReader, toRoleNames } from './membership';

describe('membership', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;

  const adspRoles = (realm: string) => ({
    realmMappings: [{ name: `default-roles-${realm}` }, { name: 'offline_access' }, { name: 'reviewer' }],
    clientMappings: {
      'urn:ads:platform:tenant-service': { mappings: [{ name: 'tenant-admin' }] },
      'realm-management': { mappings: [{ name: 'manage-users' }] },
    },
  });

  const GATEWAY = 'urn:ads:platform:tenant-metrics-gateway';

  // Users in each realm, by core user ID, and the realms that have the gateway client.
  function keycloakWith(
    users: Record<string, Record<string, { id: string; enabled: boolean }>>,
    gatewayRealms: string[] = [],
  ) {
    return {
      users: {
        find: jest.fn(({ realm, idpUserId }) =>
          Promise.resolve(users[realm]?.[idpUserId] ? [users[realm][idpUserId]] : []),
        ),
        listRoleMappings: jest.fn(({ realm }) => Promise.resolve(adspRoles(realm))),
        // The viewer role comes through tenant-admin, so it's only in the effective (composite) mappings.
        listCompositeClientRoleMappings: jest.fn(() => Promise.resolve([{ name: 'tenant-metrics-viewer' }])),
      },
      clients: {
        find: jest.fn(({ realm, clientId }) =>
          Promise.resolve(clientId === GATEWAY && gatewayRealms.includes(realm) ? [{ id: `${realm}-gateway` }] : []),
        ),
      },
    };
  }

  describe('toRoleNames', () => {
    it('keeps realm roles and ADSP client roles, without Keycloak built-ins', () => {
      expect(toRoleNames('realm-a', adspRoles('realm-a'))).toEqual([
        'reviewer',
        'urn:ads:platform:tenant-service:tenant-admin',
      ]);
    });
  });

  describe('findMemberships', () => {
    it('returns exactly the realms where the core user has a linked account, with the account and its roles', async () => {
      const keycloak = keycloakWith({
        'realm-a': { 'core-user': { id: 'a-user', enabled: true } },
        'realm-c': { 'core-user': { id: 'c-user', enabled: true } },
      });
      const reader = createMembershipReader(loggerMock, () =>
        Promise.resolve(keycloak as unknown as KeycloakAdminClient),
      );

      const memberships = await reader.findMemberships('core-user', ['realm-a', 'realm-b', 'realm-c']);

      expect(memberships).toEqual({
        'realm-a': { userId: 'a-user', roles: ['reviewer', 'urn:ads:platform:tenant-service:tenant-admin'] },
        'realm-c': { userId: 'c-user', roles: ['reviewer', 'urn:ads:platform:tenant-service:tenant-admin'] },
      });
    });

    it('matches on the core identity link, never on email', async () => {
      const keycloak = keycloakWith({ 'realm-a': { 'core-user': { id: 'a-user', enabled: true } } });
      const reader = createMembershipReader(loggerMock, () =>
        Promise.resolve(keycloak as unknown as KeycloakAdminClient),
      );

      expect(await reader.findMemberships('other-core-user', ['realm-a'])).toEqual({});
      expect(keycloak.users.find).toHaveBeenCalledWith({
        realm: 'realm-a',
        idpAlias: 'core',
        idpUserId: 'other-core-user',
        briefRepresentation: true,
      });
    });

    it('leaves out disabled accounts', async () => {
      const keycloak = keycloakWith({ 'realm-a': { 'core-user': { id: 'a-user', enabled: false } } });
      const reader = createMembershipReader(loggerMock, () =>
        Promise.resolve(keycloak as unknown as KeycloakAdminClient),
      );

      expect(await reader.findMemberships('core-user', ['realm-a'])).toEqual({});
    });

    it('signs in once per batch of realms', async () => {
      const keycloak = keycloakWith({});
      const signIn = jest.fn(() => Promise.resolve(keycloak as unknown as KeycloakAdminClient));
      const reader = createMembershipReader(loggerMock, signIn, 2);

      await reader.findMemberships('core-user', ['realm-a', 'realm-b', 'realm-c']);

      expect(signIn.mock.calls).toEqual([[['realm-a', 'realm-b']], [['realm-c']]]);
    });

    it('retries a failed batch realm by realm, so a realm without its scope does not hide the others', async () => {
      const keycloak = keycloakWith({ 'realm-b': { 'core-user': { id: 'b-user', enabled: true } } });
      const signIn = jest.fn((realms: string[]) =>
        realms.includes('realm-a')
          ? Promise.reject(Object.assign(new Error('invalid_scope'), { response: { status: 400 } }))
          : Promise.resolve(keycloak as unknown as KeycloakAdminClient),
      );
      const reader = createMembershipReader(loggerMock, signIn);

      expect(await reader.findMemberships('core-user', ['realm-a', 'realm-b'])).toEqual({
        'realm-b': { userId: 'b-user', roles: ['reviewer', 'urn:ads:platform:tenant-service:tenant-admin'] },
      });
      expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining("'realm-a'"), expect.anything());
    });

    it('adds the effective roles of the requested client, such as one included in tenant-admin', async () => {
      const keycloak = keycloakWith({ 'realm-a': { 'core-user': { id: 'a-user', enabled: true } } }, ['realm-a']);
      const reader = createMembershipReader(loggerMock, () =>
        Promise.resolve(keycloak as unknown as KeycloakAdminClient),
      );

      expect(await reader.findMemberships('core-user', ['realm-a'], GATEWAY)).toEqual({
        'realm-a': {
          userId: 'a-user',
          roles: ['reviewer', 'urn:ads:platform:tenant-service:tenant-admin', `${GATEWAY}:tenant-metrics-viewer`],
        },
      });
      expect(keycloak.users.listCompositeClientRoleMappings).toHaveBeenCalledWith({
        realm: 'realm-a',
        id: 'a-user',
        clientUniqueId: 'realm-a-gateway',
      });
    });

    it('lists an effective role that is also assigned directly only once', async () => {
      const keycloak = keycloakWith({ 'realm-a': { 'core-user': { id: 'a-user', enabled: true } } });
      keycloak.clients.find.mockResolvedValueOnce([{ id: 'tenant-service' }]);
      keycloak.users.listCompositeClientRoleMappings.mockResolvedValueOnce([{ name: 'tenant-admin' }]);
      const reader = createMembershipReader(loggerMock, () =>
        Promise.resolve(keycloak as unknown as KeycloakAdminClient),
      );

      const memberships = await reader.findMemberships('core-user', ['realm-a'], 'urn:ads:platform:tenant-service');

      expect(memberships['realm-a'].roles).toEqual(['reviewer', 'urn:ads:platform:tenant-service:tenant-admin']);
    });

    it('adds no roles for a client that the realm does not have', async () => {
      const keycloak = keycloakWith({ 'realm-a': { 'core-user': { id: 'a-user', enabled: true } } });
      const reader = createMembershipReader(loggerMock, () =>
        Promise.resolve(keycloak as unknown as KeycloakAdminClient),
      );

      expect(await reader.findMemberships('core-user', ['realm-a'], GATEWAY)).toEqual({
        'realm-a': { userId: 'a-user', roles: ['reviewer', 'urn:ads:platform:tenant-service:tenant-admin'] },
      });
      expect(keycloak.users.listCompositeClientRoleMappings).not.toHaveBeenCalled();
      expect(loggerMock.debug).toHaveBeenCalledWith(
        `Client '${GATEWAY}' not found in realm 'realm-a'; no effective roles added.`,
        expect.anything(),
      );
    });

    it('looks up no client without one requested', async () => {
      const keycloak = keycloakWith({ 'realm-a': { 'core-user': { id: 'a-user', enabled: true } } }, ['realm-a']);
      const reader = createMembershipReader(loggerMock, () =>
        Promise.resolve(keycloak as unknown as KeycloakAdminClient),
      );

      await reader.findMemberships('core-user', ['realm-a']);

      expect(keycloak.clients.find).not.toHaveBeenCalled();
      expect(keycloak.users.listCompositeClientRoleMappings).not.toHaveBeenCalled();
    });

    it('fails on bad credentials instead of retrying every realm', async () => {
      const signIn = jest.fn(() =>
        Promise.reject(Object.assign(new Error('invalid_client'), { response: { status: 401 } })),
      );
      const reader = createMembershipReader(loggerMock, signIn);

      await expect(reader.findMemberships('core-user', ['realm-a', 'realm-b'])).rejects.toThrow('invalid_client');
      expect(signIn).toHaveBeenCalledTimes(1);
    });
  });
});
