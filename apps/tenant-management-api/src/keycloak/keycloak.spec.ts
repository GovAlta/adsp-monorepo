import { adspId } from '@abgov/adsp-service-sdk';
import { InvalidOperationError } from '@core-services/core-common';
import type KeycloakAdminClient from '@keycloak/keycloak-admin-client';
import type ClientRepresentation from '@keycloak/keycloak-admin-client/lib/defs/clientRepresentation';
import axios from 'axios';
import { Logger } from 'winston';
import { Tenant, TenantServiceRoles } from '../tenant';
import { KeycloakRealmServiceImpl, DEFAULT_IDP_NAME } from './keycloak';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('KeycloakRealmService', () => {
  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as Logger;

  const keycloakClientMock = {
    accessToken: '123',
    authenticationManagement: {
      createFlow: jest.fn(),
    },
    realms: {
      create: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      del: jest.fn(),
    },
    clients: {
      create: jest.fn(),
      find: jest.fn(),
      update: jest.fn(),
      findRole: jest.fn(),
      listRoles: jest.fn(),
      del: jest.fn(),
      addOptionalClientScope: jest.fn(),
      addDefaultClientScope: jest.fn(),
      addClientScopeMappings: jest.fn(),
      getServiceAccountUser: jest.fn(),
    },
    clientScopes: {
      create: jest.fn(),
      findOneByName: jest.fn(),
      addClientScopeMappings: jest.fn(),
    },
    roles: {
      createComposite: jest.fn(),
    },
    identityProviders: {
      create: jest.fn(),
    },
    users: {
      create: jest.fn(),
      addClientRoleMappings: jest.fn(),
    },
  };

  const tenant: Tenant = {
    id: 'test',
    name: 'Test',
    adminEmail: 'tester@test.co',
    realm: 'test-realm',
  };

  const brokerClientId = `broker-${tenant.realm}`;

  beforeEach(() => {
    axiosMock.get.mockReset();

    // Create
    keycloakClientMock.realms.findOne.mockReset();
    keycloakClientMock.realms.create.mockReset();

    keycloakClientMock.clients.create.mockReset();
    keycloakClientMock.clients.find.mockReset();
    keycloakClientMock.clients.findRole.mockReset();
    keycloakClientMock.clients.listRoles.mockReset();
    keycloakClientMock.clients.addOptionalClientScope.mockReset();
    keycloakClientMock.clients.addDefaultClientScope.mockReset();
    keycloakClientMock.clients.addClientScopeMappings.mockReset();
    keycloakClientMock.clients.getServiceAccountUser.mockReset();

    keycloakClientMock.clientScopes.create.mockReset();
    keycloakClientMock.clientScopes.findOneByName.mockReset();
    keycloakClientMock.clientScopes.addClientScopeMappings.mockReset();

    keycloakClientMock.users.create.mockReset();
    keycloakClientMock.users.addClientRoleMappings.mockReset();

    keycloakClientMock.roles.createComposite.mockReset();
    keycloakClientMock.identityProviders.create.mockReset();
    keycloakClientMock.authenticationManagement.createFlow.mockReset();

    // Delete
    keycloakClientMock.realms.del.mockReset();
    keycloakClientMock.realms.update.mockReset();
    keycloakClientMock.clients.update.mockReset();
    keycloakClientMock.clients.find.mockReset();
    keycloakClientMock.clients.del.mockReset();
    Object.values(loggerMock).forEach((log: jest.Mock) => log.mockClear());
  });

  it('can be created', () => {
    const service = new KeycloakRealmServiceImpl(loggerMock, 'https://access-service', 'core', () =>
      Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
    );
    expect(service).toBeTruthy();
  });

  describe('deleteRealm', () => {
    const service = new KeycloakRealmServiceImpl(loggerMock, 'https://access-service', 'core', () =>
      Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
    );

    it('can delete realm', async () => {
      keycloakClientMock.clients.find.mockResolvedValueOnce([{ id: 'broker-123', clientId: brokerClientId }]);

      const deleted = await service.deleteRealm(tenant);
      expect(deleted).toBeTruthy();

      expect(keycloakClientMock.realms.del).toHaveBeenCalledWith(expect.objectContaining({ realm: tenant.realm }));
      expect(keycloakClientMock.clients.find).toHaveBeenCalledWith(expect.objectContaining({ realm: 'core' }));
      expect(keycloakClientMock.clients.del).toHaveBeenCalledWith(
        expect.objectContaining({ realm: 'core', id: 'broker-123' }),
      );
    });

    it('can succeed for no realm', async () => {
      await expect(service.deleteRealm({ ...tenant, realm: null })).resolves.toBe(true);
    });

    it('can return false for delete realm error', async () => {
      keycloakClientMock.clients.find.mockResolvedValueOnce([{ id: 'broker-123', clientId: brokerClientId }]);
      keycloakClientMock.realms.del.mockRejectedValueOnce(
        Object.assign(new Error('oh noes!'), { responseData: { error: 'unknown_error' } }),
      );

      const deleted = await service.deleteRealm(tenant);
      expect(deleted).toBeFalsy();

      expect(keycloakClientMock.realms.del).toHaveBeenCalledWith(expect.objectContaining({ realm: tenant.realm }));
      expect(keycloakClientMock.clients.find).toHaveBeenCalledWith(expect.objectContaining({ realm: 'core' }));
      expect(keycloakClientMock.clients.del).toHaveBeenCalledWith(
        expect.objectContaining({ realm: 'core', id: 'broker-123' }),
      );
      expect(loggerMock.error).toHaveBeenCalledWith(
        `Failed to delete realm '${tenant.realm}': oh noes! — KC: {"error":"unknown_error"}`,
        { context: 'RealmService' },
      );
    });

    it('can return false and log when the admin client cannot be created', async () => {
      const failingService = new KeycloakRealmServiceImpl(loggerMock, 'https://access-service', 'core', () =>
        Promise.reject(new Error('invalid_client')),
      );

      await expect(failingService.deleteRealm(tenant)).resolves.toBe(false);

      expect(keycloakClientMock.clients.del).not.toHaveBeenCalled();
      expect(keycloakClientMock.realms.del).not.toHaveBeenCalled();
      expect(loggerMock.error).toHaveBeenCalledWith(
        `Failed to get an admin client to delete realm '${tenant.realm}': invalid_client`,
        { context: 'RealmService' },
      );
    });

    it('can treat a realm that does not exist as deleted', async () => {
      keycloakClientMock.clients.find.mockResolvedValueOnce([]);
      keycloakClientMock.realms.del.mockRejectedValueOnce(
        Object.assign(new Error('Realm not found.'), { response: { status: 404 } }),
      );

      const deleted = await service.deleteRealm(tenant);
      expect(deleted).toBe(true);
    });

    it('can still return false for a realm delete that fails for another reason', async () => {
      keycloakClientMock.clients.find.mockResolvedValueOnce([]);
      keycloakClientMock.realms.del.mockRejectedValueOnce(
        Object.assign(new Error('Server error.'), { response: { status: 500 } }),
      );

      const deleted = await service.deleteRealm(tenant);
      expect(deleted).toBe(false);
    });

    it('can handle broker client delete error', async () => {
      keycloakClientMock.clients.find.mockResolvedValueOnce([{ id: 'broker-123', clientId: brokerClientId }]);
      keycloakClientMock.clients.del.mockRejectedValueOnce(new Error('oh noes!'));

      const deleted = await service.deleteRealm(tenant);
      expect(deleted).toBeFalsy();

      expect(keycloakClientMock.realms.del).toHaveBeenCalledWith(expect.objectContaining({ realm: tenant.realm }));
      expect(keycloakClientMock.clients.find).toHaveBeenCalledWith(expect.objectContaining({ realm: 'core' }));
      expect(keycloakClientMock.clients.del).toHaveBeenCalledWith(
        expect.objectContaining({ realm: 'core', id: 'broker-123' }),
      );
      expect(loggerMock.error).toHaveBeenCalledWith(
        `Failed to delete IdP broker client of realm '${tenant.realm}': oh noes!`,
        { context: 'RealmService' },
      );
    });

    it('can handle broker client not found', async () => {
      keycloakClientMock.clients.find.mockResolvedValueOnce([]);

      const deleted = await service.deleteRealm(tenant);
      expect(deleted).toBeTruthy();

      expect(keycloakClientMock.realms.del).toHaveBeenCalledWith(expect.objectContaining({ realm: tenant.realm }));
      expect(keycloakClientMock.clients.find).toHaveBeenCalledWith(expect.objectContaining({ realm: 'core' }));
      expect(keycloakClientMock.clients.del).not.toHaveBeenCalled();
    });
  });

  describe('disableRealm and enableRealm', () => {
    const service = new KeycloakRealmServiceImpl(loggerMock, 'https://access-service', 'core', () =>
      Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
    );

    it.each([
      ['disableRealm', false],
      ['enableRealm', true],
    ] as const)('can %s and its broker client', async (method, enabled) => {
      keycloakClientMock.clients.find.mockResolvedValueOnce([{ id: 'broker-123', clientId: brokerClientId }]);

      await service[method](tenant);

      expect(keycloakClientMock.realms.update).toHaveBeenCalledWith({ realm: tenant.realm }, { enabled });
      expect(keycloakClientMock.clients.update).toHaveBeenCalledWith({ realm: 'core', id: 'broker-123' }, { enabled });
      expect(keycloakClientMock.realms.del).not.toHaveBeenCalled();
      expect(keycloakClientMock.clients.del).not.toHaveBeenCalled();
    });

    it('can handle broker client not found', async () => {
      keycloakClientMock.clients.find.mockResolvedValueOnce([]);

      await service.disableRealm(tenant);

      expect(keycloakClientMock.realms.update).toHaveBeenCalledWith({ realm: tenant.realm }, { enabled: false });
      expect(keycloakClientMock.clients.update).not.toHaveBeenCalled();
    });

    it('can do nothing for no realm', async () => {
      await service.disableRealm({ ...tenant, realm: null });

      expect(keycloakClientMock.realms.update).not.toHaveBeenCalled();
    });

    it('can throw for realm update error', async () => {
      keycloakClientMock.realms.update.mockRejectedValueOnce(new Error('oh noes!'));

      await expect(service.disableRealm(tenant)).rejects.toThrow('oh noes!');
      expect(keycloakClientMock.clients.update).not.toHaveBeenCalled();
      expect(loggerMock.error).toHaveBeenCalledWith(
        `Failed to disable realm '${tenant.realm}' at step 'update realm': oh noes!`,
        { context: 'RealmService' },
      );
    });

    it('can log the Keycloak response and throw for broker client update error', async () => {
      const error = Object.assign(new Error('Request failed with status code 403'), {
        responseData: { error: 'unknown_error' },
      });
      keycloakClientMock.clients.find.mockResolvedValueOnce([{ id: 'broker-123', clientId: brokerClientId }]);
      keycloakClientMock.clients.update.mockRejectedValueOnce(error);

      await expect(service.disableRealm(tenant)).rejects.toBe(error);
      expect(keycloakClientMock.realms.update).toHaveBeenCalledWith({ realm: tenant.realm }, { enabled: false });
      expect(loggerMock.error).toHaveBeenCalledWith(
        `Failed to disable realm '${tenant.realm}' at step 'update IdP broker client': ` +
          'Request failed with status code 403 — KC: {"error":"unknown_error"}',
        { context: 'RealmService' },
      );
    });
  });

  describe('createRealm', () => {
    const createkcAdminClient = jest.fn(() => Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient));
    const service = new KeycloakRealmServiceImpl(loggerMock, 'https://access-service', 'core', createkcAdminClient);

    it('can create realm', async () => {
      const name = 'My tenant';
      const adminEmail = 'test-admin@gov.ab.ca';
      const realm = 'my-tenant-realm';
      const serviceRoles = {
        serviceId: adspId`urn:ads:platform:test-service`,
        roles: [{ role: 'tester', description: 'Tester role for testing.', inTenantAdmin: true }],
      };

      const testerRole = { id: 'tester-role-123' };
      const viewerRole = { id: 'tenant-metrics-viewer-role-123' };

      keycloakClientMock.clients.find
        .mockResolvedValueOnce([{ id: 'tenant-service-client-123' }])
        // createAdspCliAdminScope looks up adsp-cli before createTenantAdminComposite runs
        .mockResolvedValueOnce([{ id: 'adsp-cli-client-123' }])
        .mockResolvedValueOnce([{ id: 'test-service-client-123' }])
        // the built-in tenant metrics gateway comes after the registered services
        .mockResolvedValueOnce([{ id: 'tenant-metrics-gateway-client-123' }])
        .mockResolvedValueOnce([{ id: 'realm-management-client-123' }])
        // grantClientScopeMappings for adsp-cli: adsp-cli, config-service, agent-service (not in realm → []), directory-service
        .mockResolvedValueOnce([{ id: 'adsp-cli-client-123' }])
        .mockResolvedValueOnce([{ id: 'config-service-client-123' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'directory-service-client-123' }])
        // grantClientScopeMappings for adsp-mcp: adsp-mcp only, it has no mappings
        .mockResolvedValueOnce([{ id: 'adsp-mcp-client-123' }])
        .mockResolvedValueOnce([{ id: 'realm-management-client-123' }])
        .mockResolvedValueOnce([{ id: 'adsp-cli-ci-client-123' }])
        .mockResolvedValueOnce([{ id: 'config-service-client-123' }])
        .mockResolvedValueOnce([{ id: 'realm-management-client-123' }])
        .mockResolvedValueOnce([{ id: 'my-tenant-broker-client-123' }]);
      keycloakClientMock.clients.findRole
        .mockResolvedValueOnce({ id: 'tenant-admin-role-123', name: 'tenant-admin' })
        .mockResolvedValueOnce(testerRole)
        .mockResolvedValueOnce(viewerRole)
        .mockResolvedValueOnce({ id: 'manage-clients-role-123', name: 'manage-clients' })
        .mockResolvedValueOnce({ id: 'manage-users-role-123', name: 'manage-users' })
        // grantClientScopeMappings for adsp-cli: configuration-admin from config-service, directory-admin from directory-service
        .mockResolvedValueOnce({ id: 'config-admin-role-123', name: 'configuration-admin' })
        .mockResolvedValueOnce({ id: 'directory-admin-role-123', name: 'directory-admin' })
        .mockResolvedValueOnce({ id: 'config-admin-role-123', name: 'configuration-admin' })
        .mockResolvedValueOnce({ id: 'manage-clients-role-123', name: 'manage-clients' })
        .mockResolvedValueOnce({ id: 'manage-users-role-123', name: 'manage-users' });

      keycloakClientMock.clientScopes.create.mockResolvedValueOnce({});
      keycloakClientMock.clientScopes.findOneByName
        .mockResolvedValueOnce({ id: 'adsp-cli-admin-scope-123' })
        .mockResolvedValueOnce({ id: 'adsp-cli-admin-scope-123' });
      keycloakClientMock.clients.addOptionalClientScope.mockResolvedValueOnce(undefined);
      keycloakClientMock.clients.getServiceAccountUser.mockResolvedValueOnce({ id: 'ci-service-account-user-123' });

      keycloakClientMock.users.create.mockResolvedValueOnce({ id: 'admin-user-123' });
      keycloakClientMock.clients.listRoles.mockResolvedValueOnce([
        { id: 'realm-admin-role-123', name: 'realm-admin' },
        { id: 'realm-admin-role-321', name: 'manage-realm' },
        { id: 'realm-admin-role-456', name: 'impersonation' },
      ]);

      axiosMock.get.mockResolvedValueOnce({ data: [{ id: 'execution-123' }] });

      keycloakClientMock.realms.findOne.mockResolvedValueOnce({});

      await service.createRealm([serviceRoles], { realm, adminEmail, name });

      // Expect two calls since after realm creation client needs to be re-authenticated to have permissions for new realm.
      expect(createkcAdminClient).toHaveBeenCalledTimes(2);

      expect(keycloakClientMock.clients.create).toHaveBeenCalledWith(expect.objectContaining({ realm: 'core' }));
      expect(keycloakClientMock.realms.create).toHaveBeenCalledWith(
        expect.objectContaining({
          displayName: name,
          displayNameHtml: name,
          eventsEnabled: true,
          adminEventsEnabled: true,
          eventsExpiration: 90 * 24 * 60 * 60,
          bruteForceProtected: true,
          permanentLockout: false,
          clients: expect.arrayContaining([expect.objectContaining({ clientId: 'adsp-cli', enabled: true })]),
          clientScopeMappings: expect.objectContaining({
            'adsp-cli': expect.arrayContaining([
              expect.objectContaining({ client: 'urn:ads:platform:configuration-service' }),
            ]),
          }),
        }),
      );
      expect(keycloakClientMock.clients.find).toHaveBeenCalledWith(
        expect.objectContaining({ clientId: 'urn:ads:platform:tenant-service' }),
      );
      expect(keycloakClientMock.clients.findRole).toHaveBeenCalledWith(
        expect.objectContaining({ id: `tenant-service-client-123`, roleName: TenantServiceRoles.TenantAdmin }),
      );
      expect(keycloakClientMock.roles.createComposite).toHaveBeenCalledWith(
        expect.objectContaining({ roleId: 'tenant-admin-role-123' }),
        expect.arrayContaining([testerRole, viewerRole]),
      );
      expect(keycloakClientMock.realms.create).toHaveBeenCalledWith(
        expect.objectContaining({
          clients: expect.arrayContaining([
            expect.objectContaining({ clientId: 'urn:ads:platform:tenant-metrics-gateway', bearerOnly: true }),
          ]),
          roles: {
            client: expect.objectContaining({
              'urn:ads:platform:tenant-metrics-gateway': [expect.objectContaining({ name: 'tenant-metrics-viewer' })],
            }),
          },
        }),
      );
      expect(keycloakClientMock.clients.findRole).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'tenant-metrics-gateway-client-123', roleName: 'tenant-metrics-viewer' }),
      );
      expect(keycloakClientMock.clientScopes.findOneByName).toHaveBeenCalledWith(
        expect.objectContaining({ realm, name: 'adsp-cli-admin' }),
      );
      // Must target the adsp-cli CLIENT. A realm-level optional scope only seeds clients created after it,
      // and adsp-cli is created earlier in the realm payload, so it would silently never get the scope.
      expect(keycloakClientMock.clients.addOptionalClientScope).toHaveBeenCalledWith({
        realm,
        id: 'adsp-cli-client-123',
        clientScopeId: 'adsp-cli-admin-scope-123',
      });
      expect(keycloakClientMock.clientScopes.addClientScopeMappings).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'adsp-cli-admin-scope-123', client: 'realm-management-client-123' }),
        expect.arrayContaining([
          expect.objectContaining({ name: 'manage-clients' }),
          expect.objectContaining({ name: 'manage-users' }),
        ]),
      );
      expect(keycloakClientMock.clients.addClientScopeMappings).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'adsp-cli-client-123', client: 'config-service-client-123' }),
        expect.arrayContaining([expect.objectContaining({ name: 'configuration-admin' })]),
      );

      expect(keycloakClientMock.realms.create).toHaveBeenCalledWith(
        expect.objectContaining({
          clients: expect.arrayContaining([
            expect.objectContaining({
              clientId: 'urn:ads:platform:adsp-mcp',
              enabled: true,
              publicClient: true,
              standardFlowEnabled: true,
              implicitFlowEnabled: false,
              directAccessGrantsEnabled: false,
              serviceAccountsEnabled: false,
              consentRequired: true,
              fullScopeAllowed: true,
              attributes: {
                'pkce.code.challenge.method': 'S256',
                'access.token.lifespan': '600',
                'client.offline.session.idle.timeout': '36000',
              },
              redirectUris: ['https://mcp.example.test/oauth/callback', 'http://localhost:3000/oauth/callback'],
              webOrigins: [],
            }),
          ]),
        }),
      );
      // Realm JSON keys clientScopeMappings by the role-owning client, so an adsp-mcp key would create stray roles.
      expect(keycloakClientMock.realms.create.mock.calls[0][0].clientScopeMappings).not.toHaveProperty(
        'urn:ads:platform:adsp-mcp',
      );
      const adspMcpClient = keycloakClientMock.realms.create.mock.calls[0][0].clients.find(
        (c: { clientId: string }) => c.clientId === 'urn:ads:platform:adsp-mcp',
      );
      expect(adspMcpClient.description.length).toBeLessThanOrEqual(255);

      const newRealmClients: ClientRepresentation[] = keycloakClientMock.realms.create.mock.calls[0][0].clients;
      const audiencesOf = ({ protocolMappers }: ClientRepresentation) =>
        protocolMappers
          .filter(({ protocolMapper }) => protocolMapper === 'oidc-audience-mapper')
          .map(({ protocolMapper, config }) => [
            protocolMapper,
            config['included.client.audience'],
            config['access.token.claim'],
            config['id.token.claim'],
          ]);
      const formApp = newRealmClients.find(({ clientId }) => clientId === 'urn:ads:platform:form-app');
      expect(formApp).toMatchObject({
        name: 'ADSP Form App',
        publicClient: true,
        standardFlowEnabled: true,
        implicitFlowEnabled: false,
        directAccessGrantsEnabled: false,
        serviceAccountsEnabled: false,
        redirectUris: ['https://form.example.test/*'],
        webOrigins: ['https://form.example.test'],
        attributes: {
          'pkce.code.challenge.method': 'S256',
          'post.logout.redirect.uris': 'https://form.example.test/*',
        },
      });
      expect(audiencesOf(formApp)).toEqual(
        [
          'urn:ads:platform:form-service',
          'urn:ads:platform:comment-service',
          'urn:ads:platform:push-service',
          'urn:ads:platform:form-gateway',
          'urn:ads:platform:file-service',
        ].map((audience) => ['oidc-audience-mapper', audience, 'true', 'false']),
      );
      expect(formApp.protocolMappers).toContainEqual({
        name: 'form-applicant-role',
        protocol: 'openid-connect',
        protocolMapper: 'oidc-hardcoded-role-mapper',
        config: { role: 'urn:ads:platform:form-service.form-applicant' },
      });
      expect(formApp.description.length).toBeLessThanOrEqual(255);

      const formAdminApp = newRealmClients.find(({ clientId }) => clientId === 'urn:ads:platform:form-admin-app');
      expect(formAdminApp).toMatchObject({
        name: 'ADSP Form Admin App',
        publicClient: true,
        standardFlowEnabled: true,
        implicitFlowEnabled: false,
        directAccessGrantsEnabled: false,
        serviceAccountsEnabled: false,
        redirectUris: [
          'https://form-admin.example.test/auth/callback*',
          'https://form-admin.example.test/silent-check-sso.html',
        ],
        webOrigins: ['https://form-admin.example.test'],
        attributes: {
          'pkce.code.challenge.method': 'S256',
          'post.logout.redirect.uris': 'https://form-admin.example.test/auth/callback*',
        },
      });
      expect(audiencesOf(formAdminApp)).toEqual(
        [
          'urn:ads:platform:form-service',
          'urn:ads:platform:cache-service',
          'urn:ads:platform:directory-service',
          'urn:ads:platform:comment-service',
          'urn:ads:platform:file-service',
          'urn:ads:platform:push-service',
          'urn:ads:platform:export-service',
          'urn:ads:platform:calendar-service',
          'urn:ads:platform:notification-service',
        ].map((audience) => ['oidc-audience-mapper', audience, 'true', 'false']),
      );
      expect(formAdminApp.description.length).toBeLessThanOrEqual(255);
      expect(
        keycloakClientMock.clients.addClientScopeMappings.mock.calls.filter(
          ([target]) => target.id === 'adsp-mcp-client-123',
        ),
      ).toEqual([]);
      // The adsp-cli grant and the CI service account each look up configuration-admin once.
      expect(
        keycloakClientMock.clients.findRole.mock.calls.filter(
          ([query]) => query.id === 'config-service-client-123' && query.roleName === 'configuration-admin',
        ),
      ).toHaveLength(2);

      axiosMock.get.mockResolvedValueOnce({ data: [{ id: 'execution-123' }] });

      expect(keycloakClientMock.authenticationManagement.createFlow).toHaveBeenCalledWith(
        expect.objectContaining({ realm, topLevel: true, builtIn: false }),
      );
      expect(axios.post).toHaveBeenCalledTimes(2);
      expect(axios.put).toHaveBeenCalledTimes(1);

      expect(keycloakClientMock.identityProviders.create).toHaveBeenCalledWith(
        expect.objectContaining({ alias: 'core' }),
      );
      expect(keycloakClientMock.users.create).toHaveBeenCalledWith(expect.objectContaining({ email: adminEmail }));
      expect(keycloakClientMock.clients.listRoles).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'realm-management-client-123' }),
      );
      expect(keycloakClientMock.users.addClientRoleMappings).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'admin-user-123',
          realm,
          roles: expect.arrayContaining([expect.objectContaining({ id: 'realm-admin-role-321' })]),
        }),
      );
      expect(keycloakClientMock.users.addClientRoleMappings).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'admin-user-123',
          realm,
          roles: expect.arrayContaining([
            expect.objectContaining({ id: 'tenant-admin-role-123', name: 'tenant-admin' }),
          ]),
        }),
      );
      expect(keycloakClientMock.realms.findOne).toHaveBeenCalledWith(expect.objectContaining({ realm }));
    });

    it('can use the registered tenant metrics gateway instead of the built-in one', async () => {
      // Stop after the realm is created; only the realm payload matters here.
      const stopAfterRealmCreate = jest
        .fn()
        .mockResolvedValueOnce(keycloakClientMock)
        .mockRejectedValueOnce(new Error('stop'));
      const registeredGateway = {
        serviceId: adspId`urn:ads:platform:tenant-metrics-gateway`,
        roles: [{ role: 'tenant-metrics-viewer', description: 'Registered viewer role.', inTenantAdmin: true }],
      };

      await expect(
        new KeycloakRealmServiceImpl(loggerMock, 'https://access-service', 'core', stopAfterRealmCreate).createRealm(
          [registeredGateway],
          { realm: 'my-tenant-realm', adminEmail: 'test-admin@gov.ab.ca', name: 'My tenant' },
        ),
      ).rejects.toThrow('stop');

      const realmConfig = keycloakClientMock.realms.create.mock.calls[0][0];
      expect(
        realmConfig.clients.filter(({ clientId }) => clientId === 'urn:ads:platform:tenant-metrics-gateway'),
      ).toHaveLength(1);
      expect(realmConfig.roles.client['urn:ads:platform:tenant-metrics-gateway']).toEqual([
        { name: 'tenant-metrics-viewer', description: 'Registered viewer role.' },
      ]);
    });

    it('can throw for missing broker client', async () => {
      const name = 'My tenant';
      const adminEmail = 'test-admin@gov.ab.ca';
      const realm = 'my-tenant-realm';
      const serviceRoles = {
        serviceId: adspId`urn:ads:platform:test-service`,
        roles: [{ role: 'tester', description: 'Tester role for testing.', inTenantAdmin: true }],
      };

      const testerRole = { id: 'tester-role-123' };
      const viewerRole = { id: 'tenant-metrics-viewer-role-123' };

      keycloakClientMock.clients.find
        .mockResolvedValueOnce([{ id: 'tenant-service-client-123' }])
        // createAdspCliAdminScope looks up adsp-cli before createTenantAdminComposite runs
        .mockResolvedValueOnce([{ id: 'adsp-cli-client-123' }])
        .mockResolvedValueOnce([{ id: 'test-service-client-123' }])
        // the built-in tenant metrics gateway comes after the registered services
        .mockResolvedValueOnce([{ id: 'tenant-metrics-gateway-client-123' }])
        .mockResolvedValueOnce([{ id: 'realm-management-client-123' }])
        .mockResolvedValueOnce([{ id: 'adsp-cli-client-123' }])
        .mockResolvedValueOnce([{ id: 'config-service-client-123' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'directory-service-client-123' }])
        // grantClientScopeMappings for adsp-mcp: adsp-mcp only, it has no mappings
        .mockResolvedValueOnce([{ id: 'adsp-mcp-client-123' }])
        .mockResolvedValueOnce([{ id: 'realm-management-client-123' }])
        .mockResolvedValueOnce([{ id: 'adsp-cli-ci-client-123' }])
        .mockResolvedValueOnce([{ id: 'config-service-client-123' }])
        .mockResolvedValueOnce([{ id: 'realm-management-client-123' }])
        .mockResolvedValueOnce([]);
      keycloakClientMock.clients.findRole
        .mockResolvedValueOnce({ id: 'tenant-admin-role-123', name: 'tenant-admin' })
        .mockResolvedValueOnce(testerRole)
        .mockResolvedValueOnce(viewerRole)
        .mockResolvedValueOnce({ id: 'manage-clients-role-123', name: 'manage-clients' })
        .mockResolvedValueOnce({ id: 'manage-users-role-123', name: 'manage-users' })
        .mockResolvedValueOnce({ id: 'config-admin-role-123', name: 'configuration-admin' })
        .mockResolvedValueOnce({ id: 'directory-admin-role-123', name: 'directory-admin' })
        .mockResolvedValueOnce({ id: 'config-admin-role-123', name: 'configuration-admin' })
        .mockResolvedValueOnce({ id: 'manage-clients-role-123', name: 'manage-clients' })
        .mockResolvedValueOnce({ id: 'manage-users-role-123', name: 'manage-users' });

      keycloakClientMock.clientScopes.create.mockResolvedValueOnce({});
      keycloakClientMock.clientScopes.findOneByName
        .mockResolvedValueOnce({ id: 'adsp-cli-admin-scope-123' })
        .mockResolvedValueOnce({ id: 'adsp-cli-admin-scope-123' });
      keycloakClientMock.clients.addOptionalClientScope.mockResolvedValueOnce(undefined);
      keycloakClientMock.clients.getServiceAccountUser.mockResolvedValueOnce({ id: 'ci-service-account-user-123' });

      keycloakClientMock.users.create.mockResolvedValueOnce({ id: 'admin-user-123' });
      keycloakClientMock.clients.listRoles.mockResolvedValueOnce([{ id: 'realm-admin-role-123', name: 'realm-admin' }]);

      axiosMock.get.mockResolvedValueOnce({ data: [{ id: 'execution-123' }] });

      keycloakClientMock.realms.findOne.mockResolvedValueOnce({});

      await expect(service.createRealm([serviceRoles], { realm, adminEmail, name })).rejects.toThrow(
        InvalidOperationError,
      );
    });

    it('can throw for missing realm', async () => {
      const name = 'My tenant';
      const adminEmail = 'test-admin@gov.ab.ca';
      const realm = 'my-tenant-realm';
      const serviceRoles = {
        serviceId: adspId`urn:ads:platform:test-service`,
        roles: [{ role: 'tester', description: 'Tester role for testing.', inTenantAdmin: true }],
      };

      const testerRole = { id: 'tester-role-123' };
      const viewerRole = { id: 'tenant-metrics-viewer-role-123' };

      keycloakClientMock.clients.find
        .mockResolvedValueOnce([{ id: 'tenant-service-client-123' }])
        // createAdspCliAdminScope looks up adsp-cli before createTenantAdminComposite runs
        .mockResolvedValueOnce([{ id: 'adsp-cli-client-123' }])
        .mockResolvedValueOnce([{ id: 'test-service-client-123' }])
        // the built-in tenant metrics gateway comes after the registered services
        .mockResolvedValueOnce([{ id: 'tenant-metrics-gateway-client-123' }])
        .mockResolvedValueOnce([{ id: 'realm-management-client-123' }])
        .mockResolvedValueOnce([{ id: 'adsp-cli-client-123' }])
        .mockResolvedValueOnce([{ id: 'config-service-client-123' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'directory-service-client-123' }])
        // grantClientScopeMappings for adsp-mcp: adsp-mcp only, it has no mappings
        .mockResolvedValueOnce([{ id: 'adsp-mcp-client-123' }])
        .mockResolvedValueOnce([{ id: 'realm-management-client-123' }])
        .mockResolvedValueOnce([{ id: 'adsp-cli-ci-client-123' }])
        .mockResolvedValueOnce([{ id: 'config-service-client-123' }])
        .mockResolvedValueOnce([{ id: 'realm-management-client-123' }])
        .mockResolvedValueOnce([{ id: 'my-tenant-broker-client-123' }]);
      keycloakClientMock.clients.findRole
        .mockResolvedValueOnce({ id: 'tenant-admin-role-123', name: 'tenant-admin' })
        .mockResolvedValueOnce(testerRole)
        .mockResolvedValueOnce(viewerRole)
        .mockResolvedValueOnce({ id: 'manage-clients-role-123', name: 'manage-clients' })
        .mockResolvedValueOnce({ id: 'manage-users-role-123', name: 'manage-users' })
        .mockResolvedValueOnce({ id: 'config-admin-role-123', name: 'configuration-admin' })
        .mockResolvedValueOnce({ id: 'directory-admin-role-123', name: 'directory-admin' })
        .mockResolvedValueOnce({ id: 'config-admin-role-123', name: 'configuration-admin' })
        .mockResolvedValueOnce({ id: 'manage-clients-role-123', name: 'manage-clients' })
        .mockResolvedValueOnce({ id: 'manage-users-role-123', name: 'manage-users' });

      keycloakClientMock.clientScopes.create.mockResolvedValueOnce({});
      keycloakClientMock.clientScopes.findOneByName
        .mockResolvedValueOnce({ id: 'adsp-cli-admin-scope-123' })
        .mockResolvedValueOnce({ id: 'adsp-cli-admin-scope-123' });
      keycloakClientMock.clients.addOptionalClientScope.mockResolvedValueOnce(undefined);
      keycloakClientMock.clients.getServiceAccountUser.mockResolvedValueOnce({ id: 'ci-service-account-user-123' });

      keycloakClientMock.users.create.mockResolvedValueOnce({ id: 'admin-user-123' });
      keycloakClientMock.clients.listRoles.mockResolvedValueOnce([{ id: 'realm-admin-role-123', name: 'realm-admin' }]);

      axiosMock.get.mockResolvedValueOnce({ data: [{ id: 'execution-123' }] });

      keycloakClientMock.realms.findOne.mockResolvedValueOnce(null);

      await expect(service.createRealm([serviceRoles], { realm, adminEmail, name })).rejects.toThrow(
        InvalidOperationError,
      );
    });
  });

  describe('grantKcAdminApiScope', () => {
    type Granter = {
      grantKcAdminApiScope: (client: KeycloakAdminClient, realm: string, webappClientId: string) => Promise<void>;
    };
    const service = new KeycloakRealmServiceImpl(
      loggerMock,
      'https://access-service',
      'core',
      () => Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
    ) as unknown as Granter;
    const kcClient = keycloakClientMock as unknown as KeycloakAdminClient;

    it('assigns the kc-admin-api scope to the tenant webapp client as a default scope', async () => {
      keycloakClientMock.clientScopes.findOneByName.mockResolvedValueOnce({ id: 'kc-admin-api-scope-123' });

      await service.grantKcAdminApiScope(kcClient, 'my-realm', 'webapp-client-123');

      expect(keycloakClientMock.clientScopes.findOneByName).toHaveBeenCalledWith({
        realm: 'my-realm',
        name: 'kc-admin-api',
      });
      expect(keycloakClientMock.clients.addDefaultClientScope).toHaveBeenCalledWith({
        realm: 'my-realm',
        id: 'webapp-client-123',
        clientScopeId: 'kc-admin-api-scope-123',
      });
    });

    it('skips the assignment when the realm has no kc-admin-api scope', async () => {
      keycloakClientMock.clientScopes.findOneByName.mockResolvedValueOnce(undefined);

      await service.grantKcAdminApiScope(kcClient, 'my-realm', 'webapp-client-123');

      expect(keycloakClientMock.clients.addDefaultClientScope).not.toHaveBeenCalled();
    });
  });

  describe('createRotationNoticeScope', () => {
    type Creator = { createRotationNoticeScope: (realm: string) => Promise<void> };
    const create = (clientId?: string) =>
      new KeycloakRealmServiceImpl(
        loggerMock,
        'https://access-service',
        'core',
        () => Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
        clientId
          ? {
              clientId,
              scopePrefix: 'rotation-notice-',
              createAdminClient: () => Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
            }
          : undefined,
      ) as unknown as Creator;

    it('creates the realm scope with the notice roles and attaches it to the notice job client', async () => {
      keycloakClientMock.clients.find
        .mockResolvedValueOnce([{ id: 'notifier-123' }])
        .mockResolvedValueOnce([{ id: 'my-realm-client-123' }]);
      keycloakClientMock.clients.findRole.mockImplementation(({ roleName }) =>
        Promise.resolve({ id: `${roleName}-id`, name: roleName }),
      );
      keycloakClientMock.clientScopes.create.mockResolvedValueOnce({});
      keycloakClientMock.clientScopes.findOneByName.mockResolvedValueOnce({ id: 'scope-123' });

      await create('notifier').createRotationNoticeScope('my-realm');

      expect(keycloakClientMock.clientScopes.create).toHaveBeenCalledWith(
        expect.objectContaining({ realm: 'master', name: 'rotation-notice-my-realm' }),
      );
      expect(keycloakClientMock.clientScopes.addClientScopeMappings).toHaveBeenCalledWith(
        { realm: 'master', id: 'scope-123', client: 'my-realm-client-123' },
        expect.arrayContaining([{ id: 'manage-clients-id', name: 'manage-clients' }]),
      );
      expect(keycloakClientMock.clients.addOptionalClientScope).toHaveBeenCalledWith({
        realm: 'master',
        id: 'notifier-123',
        clientScopeId: 'scope-123',
      });
    });

    it('does nothing without a notice job, and does not throw on failure', async () => {
      keycloakClientMock.clientScopes.create.mockClear();
      await create().createRotationNoticeScope('my-realm');
      expect(keycloakClientMock.clientScopes.create).not.toHaveBeenCalled();

      keycloakClientMock.clients.find.mockRejectedValueOnce(new Error('forbidden'));
      await expect(create('notifier').createRotationNoticeScope('my-realm')).resolves.toBeUndefined();
      expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining('forbidden'), expect.anything());
    });
  });

  describe('createMembershipScope', () => {
    it('creates the realm scope with only view-users and view-clients and attaches it to the membership reader client', async () => {
      const service = new KeycloakRealmServiceImpl(
        loggerMock,
        'https://access-service',
        'core',
        () => Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
        undefined,
        {
          clientId: 'tenant-membership-reader',
          scopePrefix: 'membership-reader-',
          createAdminClient: () => Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
        },
      ) as unknown as { createMembershipScope: (realm: string) => Promise<void> };
      keycloakClientMock.clients.find
        .mockResolvedValueOnce([{ id: 'reader-123' }])
        .mockResolvedValueOnce([{ id: 'my-realm-client-123' }]);
      keycloakClientMock.clients.findRole.mockImplementation(({ roleName }) =>
        Promise.resolve({ id: `${roleName}-id`, name: roleName }),
      );
      keycloakClientMock.clientScopes.create.mockResolvedValueOnce({});
      keycloakClientMock.clientScopes.findOneByName.mockResolvedValueOnce({ id: 'scope-123' });

      await service.createMembershipScope('my-realm');

      expect(keycloakClientMock.clientScopes.create).toHaveBeenCalledWith(
        expect.objectContaining({ realm: 'master', name: 'membership-reader-my-realm' }),
      );
      expect(keycloakClientMock.clientScopes.addClientScopeMappings).toHaveBeenCalledWith(
        { realm: 'master', id: 'scope-123', client: 'my-realm-client-123' },
        [
          { id: 'view-users-id', name: 'view-users' },
          { id: 'view-clients-id', name: 'view-clients' },
        ],
      );
      expect(keycloakClientMock.clients.addOptionalClientScope).toHaveBeenCalledWith({
        realm: 'master',
        id: 'reader-123',
        clientScopeId: 'scope-123',
      });
    });
  });

  describe('createWorkspaceRegistrarScope', () => {
    it('creates the realm scope with only manage-clients and attaches it to the unified workspace registrar client', async () => {
      const service = new KeycloakRealmServiceImpl(
        loggerMock,
        'https://access-service',
        'core',
        () => Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
        undefined,
        undefined,
        {
          clientId: 'tenant-unified-workspace-registrar',
          scopePrefix: 'unified-workspace-registrar-',
          createAdminClient: () => Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
        },
      ) as unknown as { createWorkspaceRegistrarScope: (realm: string) => Promise<void> };
      keycloakClientMock.clients.find
        .mockResolvedValueOnce([{ id: 'registrar-123' }])
        .mockResolvedValueOnce([{ id: 'my-realm-client-123' }]);
      keycloakClientMock.clients.findRole.mockImplementation(({ roleName }) =>
        Promise.resolve({ id: `${roleName}-id`, name: roleName }),
      );
      keycloakClientMock.clientScopes.create.mockResolvedValueOnce({});
      keycloakClientMock.clientScopes.findOneByName.mockResolvedValueOnce({ id: 'scope-456' });

      await service.createWorkspaceRegistrarScope('my-realm');

      expect(keycloakClientMock.clientScopes.create).toHaveBeenCalledWith(
        expect.objectContaining({ realm: 'master', name: 'unified-workspace-registrar-my-realm' }),
      );
      expect(keycloakClientMock.clientScopes.addClientScopeMappings).toHaveBeenCalledWith(
        { realm: 'master', id: 'scope-456', client: 'my-realm-client-123' },
        [{ id: 'manage-clients-id', name: 'manage-clients' }],
      );
      expect(keycloakClientMock.clients.addOptionalClientScope).toHaveBeenCalledWith({
        realm: 'master',
        id: 'registrar-123',
        clientScopeId: 'scope-456',
      });
    });
  });

  describe('createRealmPermissionsMonitorScope', () => {
    it('creates the realm scope with view-users, view-clients and view-realm and attaches it to the monitor client', async () => {
      const service = new KeycloakRealmServiceImpl(
        loggerMock,
        'https://access-service',
        'core',
        () => Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
        undefined,
        undefined,
        undefined,
        undefined,
        {
          clientId: 'tenant-realm-permissions-monitor',
          scopePrefix: 'realm-permissions-monitor-',
          createAdminClient: () => Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
        },
      ) as unknown as { createRealmPermissionsMonitorScope: (realm: string) => Promise<void> };
      keycloakClientMock.clients.find
        .mockResolvedValueOnce([{ id: 'monitor-123' }])
        .mockResolvedValueOnce([{ id: 'my-realm-client-123' }]);
      keycloakClientMock.clients.findRole.mockImplementation(({ roleName }) =>
        Promise.resolve({ id: `${roleName}-id`, name: roleName }),
      );
      keycloakClientMock.clientScopes.create.mockResolvedValueOnce({});
      keycloakClientMock.clientScopes.findOneByName.mockResolvedValueOnce({ id: 'scope-789' });

      await service.createRealmPermissionsMonitorScope('my-realm');

      expect(keycloakClientMock.clientScopes.create).toHaveBeenCalledWith(
        expect.objectContaining({ realm: 'master', name: 'realm-permissions-monitor-my-realm' }),
      );
      expect(keycloakClientMock.clientScopes.addClientScopeMappings).toHaveBeenCalledWith(
        { realm: 'master', id: 'scope-789', client: 'my-realm-client-123' },
        [
          { id: 'view-users-id', name: 'view-users' },
          { id: 'view-clients-id', name: 'view-clients' },
          { id: 'view-realm-id', name: 'view-realm' },
        ],
      );
      expect(keycloakClientMock.clients.addOptionalClientScope).toHaveBeenCalledWith({
        realm: 'master',
        id: 'monitor-123',
        clientScopeId: 'scope-789',
      });
    });
  });
  describe('manage user Idp', () => {
    const service = new KeycloakRealmServiceImpl(loggerMock, 'https://access-service', 'core', () =>
      Promise.resolve(keycloakClientMock as unknown as KeycloakAdminClient),
    );
    it('can fetch the user Id successfully', async () => {
      const userId = 'mock-user-id';
      const email = 'mock-test@gov.ab.ca';
      axiosMock.get.mockResolvedValueOnce({ data: [{ id: userId }] });
      const id = await service.findUserId('mock-realm', email);
      expect(id).toBe(userId);
    });

    it('can return null when no user id found', async () => {
      const email = 'mock-test@gov.ab.ca';
      axiosMock.get.mockResolvedValueOnce({ data: [] });
      const id = await service.findUserId('mock-realm', email);
      expect(id).toBe(null);
    });

    it('can throw and log when the keycloak lookup fails', async () => {
      const email = 'mock-test@gov.ab.ca';
      axiosMock.get.mockRejectedValueOnce(new Error('realm not found'));
      await expect(service.findUserId('mock-realm', email)).rejects.toThrow('Failed to find user id in mock-realm.');
      expect(loggerMock.error).toHaveBeenCalledWith(expect.stringContaining('realm not found'));
    });

    it('can delete IdP', async () => {
      axiosMock.get.mockResolvedValueOnce({ data: null });
      await service.deleteUserIdp('mock-user-id', 'core');
      await service.deleteUserIdp('mock-user-id', 'core', 'core');
    });

    it('encodes the path segments of the IdP delete URL', async () => {
      await service.deleteUserIdp('../../other/users/x', 'core', 'a/b');
      const [url] = axiosMock.delete.mock.calls[axiosMock.delete.mock.calls.length - 1];
      expect(url).toContain('/realms/core/users/..%2F..%2Fother%2Fusers%2Fx/federated-identity/a%2Fb');
    });

    it('can check user Idp in core', async () => {
      axiosMock.get.mockResolvedValueOnce({
        data: [
          {
            identityProvider: DEFAULT_IDP_NAME,
            userId: 'mock-user-id',
            userName: 'mock-user-name',
          },
        ],
      });
      expect(await service.checkUserDefaultIdpInCore('mock-user-id')).toBe(true);
    });
  });

  describe('with a tenant admin scope', () => {
    const baseClient = {
      accessToken: 'base-token',
      clients: { find: jest.fn(), del: jest.fn(), update: jest.fn() },
      realms: { del: jest.fn(), update: jest.fn() },
    };
    const realmClient = {
      accessToken: 'realm-token',
      clients: { find: jest.fn(), update: jest.fn() },
      realms: { del: jest.fn(), update: jest.fn() },
      roles: { find: jest.fn() },
    };
    const createAdminClient = jest.fn();
    const scopeFor = (realm: string) => ({
      name: `realm-${realm}-all`,
      attachTo: 'tenant-realm-admin',
      clientRoles: [{ client: `${realm}-realm`, roles: '*' as const }],
    });
    const tenantAdminScope = {
      clients: { base: jest.fn(), withScopes: jest.fn() },
      scopes: { ensure: jest.fn(), remove: jest.fn() },
      definitionsFor: jest.fn((_scopeNames: string[], realm: string) => [scopeFor(realm)]),
      allDefinitionsFor: (realm: string) => [scopeFor(realm)],
    };
    const service = new KeycloakRealmServiceImpl(
      loggerMock,
      'https://access-service',
      'core',
      createAdminClient,
      undefined,
      undefined,
      undefined,
      tenantAdminScope,
    );
    const scope = scopeFor(tenant.realm);

    beforeEach(() => {
      jest.clearAllMocks();
      createAdminClient.mockResolvedValue(baseClient);
      tenantAdminScope.clients.withScopes.mockResolvedValue(realmClient);
      baseClient.clients.find.mockResolvedValue([{ id: 'broker-123', clientId: brokerClientId }]);
      realmClient.clients.find.mockResolvedValue([{ id: 'broker-123', clientId: brokerClientId }]);
    });

    describe('deleteRealm', () => {
      it('deletes the broker with the base token and the realm with the realm token, then deletes the scopes', async () => {
        await expect(service.deleteRealm(tenant)).resolves.toBe(true);

        expect(baseClient.clients.del).toHaveBeenCalledWith({ realm: 'core', id: 'broker-123' });
        expect(tenantAdminScope.clients.withScopes).toHaveBeenCalledWith(scope);
        expect(realmClient.realms.del).toHaveBeenCalledWith({ realm: tenant.realm });
        expect(baseClient.realms.del).not.toHaveBeenCalled();
        expect(tenantAdminScope.scopes.remove).toHaveBeenCalledWith(scope);
      });

      it('keeps the scopes when the realm delete fails', async () => {
        realmClient.realms.del.mockRejectedValueOnce(
          Object.assign(new Error('Server error.'), { response: { status: 500 } }),
        );

        await expect(service.deleteRealm(tenant)).resolves.toBe(false);
        expect(tenantAdminScope.scopes.remove).not.toHaveBeenCalled();
      });

      it('falls back to the base token when there is no realm token, so a removed realm still counts as deleted', async () => {
        tenantAdminScope.clients.withScopes.mockRejectedValueOnce(new Error('Client abc-realm not found.'));
        baseClient.realms.del.mockRejectedValueOnce(
          Object.assign(new Error('Realm not found.'), { response: { status: 404 } }),
        );

        await expect(service.deleteRealm(tenant)).resolves.toBe(true);
        expect(baseClient.realms.del).toHaveBeenCalledWith({ realm: tenant.realm });
        expect(tenantAdminScope.scopes.remove).toHaveBeenCalledWith(scope);
      });

      it('still succeeds when deleting the scopes fails', async () => {
        tenantAdminScope.scopes.remove.mockRejectedValueOnce(new Error('forbidden'));

        await expect(service.deleteRealm(tenant)).resolves.toBe(true);
        expect(loggerMock.warn).toHaveBeenCalledWith(expect.stringContaining('forbidden'), expect.anything());
      });
    });

    describe('createRealm', () => {
      const newRealm = { realm: 'my-tenant-realm', adminEmail: 'test-admin@gov.ab.ca', name: 'My tenant' };
      const baseCreateClient = {
        ...baseClient,
        clients: { ...baseClient.clients, create: jest.fn() },
        realms: { create: jest.fn() },
      };

      it('creates the realm scope after the realm and continues with the realm token', async () => {
        createAdminClient.mockResolvedValue(baseCreateClient);
        tenantAdminScope.clients.withScopes.mockRejectedValueOnce(new Error('stop'));

        await expect(service.createRealm([], newRealm)).rejects.toThrow('stop');

        expect(baseCreateClient.realms.create).toHaveBeenCalled();
        expect(tenantAdminScope.definitionsFor).toHaveBeenCalledWith(['realm-{realm}-all'], newRealm.realm);
        expect(tenantAdminScope.scopes.ensure).toHaveBeenCalledWith(scopeFor(newRealm.realm));
        expect(tenantAdminScope.clients.withScopes).toHaveBeenCalledWith(scopeFor(newRealm.realm));
        expect(createAdminClient).toHaveBeenCalledTimes(1);
        expect(tenantAdminScope.scopes.ensure.mock.invocationCallOrder[0]).toBeLessThan(
          tenantAdminScope.clients.withScopes.mock.invocationCallOrder[0],
        );
      });

      it('fails when the realm scope cannot be created', async () => {
        createAdminClient.mockResolvedValue(baseCreateClient);
        tenantAdminScope.scopes.ensure.mockRejectedValueOnce(new Error('forbidden'));

        await expect(service.createRealm([], newRealm)).rejects.toThrow('forbidden');
        expect(tenantAdminScope.clients.withScopes).not.toHaveBeenCalled();
        expect(loggerMock.error).toHaveBeenCalledWith(
          `Failed to create realm '${newRealm.realm}' at step 'create realm admin scope': forbidden`,
          { context: 'RealmService' },
        );
      });
    });

    it('enables a realm with the realm token', async () => {
      await service.enableRealm(tenant);

      expect(tenantAdminScope.clients.withScopes).toHaveBeenCalledWith(scope);
      expect(realmClient.realms.update).toHaveBeenCalledWith({ realm: tenant.realm }, { enabled: true });
      expect(realmClient.clients.update).toHaveBeenCalledWith({ realm: 'core', id: 'broker-123' }, { enabled: true });
      expect(createAdminClient).not.toHaveBeenCalled();
    });

    it('finds realm roles with the realm token', async () => {
      realmClient.roles.find.mockResolvedValueOnce([{ name: 'tenant-admin' }]);

      await expect(service.findRealmRoles(tenant.realm)).resolves.toEqual([{ name: 'tenant-admin' }]);
      expect(tenantAdminScope.clients.withScopes).toHaveBeenCalledWith(scope);
    });

    it('uses the base token for the management realm', async () => {
      axiosMock.get.mockResolvedValueOnce({ data: [] });

      await service.findUserId('core', 'mock-test@gov.ab.ca');

      expect(createAdminClient).toHaveBeenCalledTimes(1);
      expect(tenantAdminScope.clients.withScopes).not.toHaveBeenCalled();
    });

    it('looks up a tenant realm user with the realm token', async () => {
      axiosMock.get.mockResolvedValueOnce({ data: [{ id: 'user-123' }] });

      await expect(service.findUserId(tenant.realm, 'mock-test@gov.ab.ca')).resolves.toBe('user-123');
      expect(axiosMock.get).toHaveBeenCalledWith(
        expect.stringContaining(`/realms/${tenant.realm}/users`),
        expect.objectContaining({ headers: { Authorization: 'Bearer realm-token' } }),
      );
    });
  });
});
