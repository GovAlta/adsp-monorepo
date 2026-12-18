import { adspId } from '@abgov/adsp-service-sdk';
import { createErrorHandler } from '@core-services/core-common';
import {
  ADSP_ADMIN_ROLE,
  ApplicationRegistration,
  CORE_REGISTERING_TENANT,
  emptyCatalogue,
  TENANT_ADMIN_ROLE,
  TenantScope,
} from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import * as express from 'express';
import * as request from 'supertest';
import { KeycloakAccessError, KeycloakConflictError, RealmClient, RegistrationKeycloak } from './keycloak';
import { createRegistrationRouter, REGISTRATION_API_PATH } from './router';
import type { RegistrationStore } from './store';

describe('application registration router', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const now = new Date('2026-12-10T22:00:00.000Z');
  const earlier = '2026-12-09T10:00:00.000Z';
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/acme`;
  const tenant = { id: tenantId, name: 'acme', realm: 'acme' };
  const admin = {
    id: 'u-1',
    name: 'Jane Admin',
    isCore: false,
    tenantId,
    roles: [TENANT_ADMIN_ROLE],
    token: { bearer: 'admin-token' },
  };
  const coreAdmin = {
    id: 'c-1',
    name: 'Core Admin',
    isCore: true,
    roles: [ADSP_ADMIN_ROLE],
    token: { bearer: 'core-token' },
  };
  const acme = tenantId.toString();
  const beta = 'urn:ads:platform:tenant-service:v2:/tenants/beta';
  const core = CORE_REGISTERING_TENANT;

  const realmClients: (Pick<RealmClient, 'id' | 'clientId'> & Partial<RealmClient> & { roles: string[] })[] = [
    {
      id: 'k1',
      clientId: 'form-admin-app',
      name: 'Form Admin App',
      bearerOnly: false,
      roles: ['form-reviewer', 'form-supervisor', 'form-auditor'],
    },
    { id: 'k2', clientId: 'intake-portal', name: 'Intake Portal', bearerOnly: false, roles: ['applicant'] },
    { id: 'k3', clientId: 'urn:ads:acme:intake-app', bearerOnly: false, roles: ['clerk'] },
    { id: 'k4', clientId: 'team/app', bearerOnly: false, roles: ['user'] },
    { id: 'k5', clientId: 'intake-api', bearerOnly: true, roles: [] },
    { id: 'k6', clientId: 'urn:ads:platform:tenant-admin-app', bearerOnly: false, roles: [] },
    { id: 'k7', clientId: 'account', bearerOnly: false, roles: [] },
    { id: 'k8', clientId: 'intake-worker', serviceAccountsEnabled: true, roles: ['worker'] },
    { id: 'k9', clientId: 'urn:ads:platform:form-admin-app', bearerOnly: false, roles: ['form-reviewer'] },
  ];

  // A tenant registration applies in its registering tenant, so the default scope follows registeringTenantId.
  const registrationOf = (
    clientId: string,
    { registeringTenantId = acme, ...overrides }: Partial<ApplicationRegistration> = {},
  ): ApplicationRegistration => ({
    registeringTenantId,
    tenantScope: { type: 'selected', tenantIds: [registeringTenantId] },
    clientId,
    enabled: false,
    roles: {},
    ...overrides,
  });
  const formAdminApp = (): ApplicationRegistration => ({
    registeringTenantId: acme,
    tenantScope: { type: 'selected', tenantIds: [acme] },
    clientId: 'form-admin-app',
    enabled: true,
    roles: { 'form-reviewer': ['formDefinition.read'] },
    lastChange: { userId: 'u-0', userName: 'Earlier Admin', at: earlier },
  });
  // Only a reserved client ID can have a core registration.
  const PLATFORM_FORM_ADMIN_APP = 'urn:ads:platform:form-admin-app';
  const coreFormAdminApp = (tenantScope: TenantScope): ApplicationRegistration => ({
    ...formAdminApp(),
    clientId: PLATFORM_FORM_ADMIN_APP,
    registeringTenantId: core,
    tenantScope,
  });

  // An in-memory registry with the store's semantics: change applies to one registering tenant's client.
  let registry: ApplicationRegistration[];
  const isOf = (registeringTenantId: string, clientId: string) => (registration: ApplicationRegistration) =>
    registration.registeringTenantId === registeringTenantId && registration.clientId === clientId;
  const stored = (registeringTenantId: string, clientId: string) => registry.find(isOf(registeringTenantId, clientId));
  const store: jest.Mocked<RegistrationStore> = { list: jest.fn(), change: jest.fn(), registry: jest.fn() };
  const keycloak: jest.Mocked<RegistrationKeycloak> = {
    listClients: jest.fn(),
    listClientRoles: jest.fn(),
    createClient: jest.fn(),
    createClientRole: jest.fn(),
  };
  const createKeycloak = jest.fn(() => keycloak);
  const getActiveCatalogue = jest.fn();
  const tenantExists = jest.fn();
  const auditService = { record: jest.fn() };

  function createApp(user: unknown = admin) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = user as never;
      req.tenant = tenant as never;
      next();
    });
    app.use(
      REGISTRATION_API_PATH,
      createRegistrationRouter({
        logger: logger as never,
        store,
        getActiveCatalogue,
        createKeycloak,
        auditService,
        tenantExists,
        now: () => now,
      }),
    );
    app.use(createErrorHandler(logger as never));
    return app;
  }
  const api = (user: unknown = admin) => request(createApp(user));
  const recordedActions = () => auditService.record.mock.calls.map(([action]) => action.name);

  beforeEach(() => {
    jest.resetAllMocks();
    createKeycloak.mockImplementation(() => keycloak);
    registry = [formAdminApp()];
    store.list.mockImplementation(async (registeringTenantId) =>
      registry.filter((registration) => registration.registeringTenantId === registeringTenantId),
    );
    store.change.mockImplementation(async (registeringTenantId, clientId, apply) => {
      const matches = isOf(registeringTenantId, clientId);
      const changed = apply(registry.find(matches), registry);
      registry = [...registry.filter((registration) => !matches(registration)), ...(changed ? [changed] : [])];
      return changed;
    });
    keycloak.listClients.mockResolvedValue(
      realmClients.map(({ roles: _roles, ...client }) => ({
        bearerOnly: false,
        protocol: 'openid-connect',
        standardFlowEnabled: true,
        implicitFlowEnabled: false,
        serviceAccountsEnabled: false,
        ...client,
      })),
    );
    keycloak.listClientRoles.mockImplementation(async (id) => realmClients.find((client) => client.id === id).roles);
    getActiveCatalogue.mockResolvedValue(formCatalogue());
    tenantExists.mockImplementation(async (id: string) => [acme, beta].includes(id));
  });

  describe('access', () => {
    it('refuses a core user without the adsp-admin role', async () => {
      const res = await api({ ...coreAdmin, roles: [TENANT_ADMIN_ROLE] }).get(`${REGISTRATION_API_PATH}/registrations`);
      expect(res.status).toBe(403);
      expect(store.list).not.toHaveBeenCalled();
    });

    it('refuses a tenant user without the tenant-admin role', async () => {
      const res = await api({ ...admin, roles: ['urn:ads:platform:configuration-service:configuration-admin'] }).get(
        `${REGISTRATION_API_PATH}/registrations`,
      );
      expect(res.status).toBe(403);
      expect(store.list).not.toHaveBeenCalled();
    });

    it('refuses a tenant user who has adsp-admin but not the tenant-admin role', async () => {
      const res = await api({ ...admin, roles: [ADSP_ADMIN_ROLE] }).get(`${REGISTRATION_API_PATH}/registrations`);
      expect(res.status).toBe(403);
      expect(store.list).not.toHaveBeenCalled();
    });

    it('uses only the tenant and realm of the request, with the admin token', async () => {
      await api().get(`${REGISTRATION_API_PATH}/registrations`).expect(200);
      expect(store.list).toHaveBeenCalledWith(acme);
      expect(createKeycloak).toHaveBeenCalledWith('acme', 'admin-token');
    });

    it('lists only the core registrations for a core adsp-admin, with the core realm', async () => {
      registry = [formAdminApp(), registrationOf('urn:ads:platform:tenant-admin-app', { registeringTenantId: core })];
      const res = await api(coreAdmin).get(`${REGISTRATION_API_PATH}/registrations`).expect(200);

      expect(res.body.registrations.map(({ clientId }) => clientId)).toEqual(['urn:ads:platform:tenant-admin-app']);
      expect(createKeycloak).toHaveBeenCalledWith('core', 'core-token');
    });

    it('keeps a tenant registration and a core registration of the same client ID apart', async () => {
      registry = [formAdminApp(), { ...formAdminApp(), registeringTenantId: core, tenantScope: { type: 'all' } }];

      const tenantList = await api().get(`${REGISTRATION_API_PATH}/registrations`).expect(200);
      const coreList = await api(coreAdmin).get(`${REGISTRATION_API_PATH}/registrations`).expect(200);

      expect(tenantList.body.registrations.map(({ registeringTenantId }) => registeringTenantId)).toEqual([acme]);
      expect(coreList.body.registrations.map(({ registeringTenantId }) => registeringTenantId)).toEqual([core]);
    });

    it('responds 403 when Keycloak refuses the admin token', async () => {
      keycloak.listClients.mockRejectedValue(new KeycloakAccessError());
      const res = await api().get(`${REGISTRATION_API_PATH}/registrations`);
      expect(res.status).toBe(403);
    });
  });

  describe('GET /catalogue', () => {
    it('returns the active catalogue with the endpoints of each permission, without lastChange', async () => {
      getActiveCatalogue.mockResolvedValue({
        ...formCatalogue(),
        lastChange: { userId: 'a', userName: 'ADSP Admin', at: earlier },
      });
      const res = await api().get(`${REGISTRATION_API_PATH}/catalogue`).expect(200);

      expect(res.body.groups).toEqual(formCatalogue().groups);
      expect(res.body.lastChange).toBeUndefined();
      expect(res.body.permissions).toEqual(formCatalogue().permissions);
    });

    it('returns empty lists when no catalogue revision is active', async () => {
      getActiveCatalogue.mockResolvedValue(emptyCatalogue());
      const res = await api().get(`${REGISTRATION_API_PATH}/catalogue`).expect(200);
      expect(res.body).toEqual({ groups: [], permissions: [] });
    });
  });

  describe('GET /clients', () => {
    it('returns registrable clients without a registration, with their roles', async () => {
      const res = await api().get(`${REGISTRATION_API_PATH}/clients`).expect(200);
      expect(res.body).toEqual({
        clients: [
          { clientId: 'intake-portal', name: 'Intake Portal', roles: ['applicant'] },
          { clientId: 'team/app', roles: ['user'] },
          { clientId: 'urn:ads:acme:intake-app', roles: ['clerk'] },
        ],
      });
    });

    it('returns the platform app clients of the core realm to a core adsp-admin', async () => {
      const res = await api(coreAdmin).get(`${REGISTRATION_API_PATH}/clients`).expect(200);
      expect(res.body.clients.map(({ clientId }) => clientId)).toContain('urn:ads:platform:tenant-admin-app');
    });

    it('returns no client whose ID is not reserved to a core adsp-admin', async () => {
      const res = await api(coreAdmin).get(`${REGISTRATION_API_PATH}/clients`).expect(200);
      expect(res.body.clients.map(({ clientId }) => clientId)).not.toContain('form-admin-app');
    });
  });

  describe('POST /clients', () => {
    const newClient = { clientId: 'case-portal', name: 'Case Portal', redirectUris: ['https://case.alberta.ca/*'] };
    const createClient = (body: Record<string, unknown> = newClient, user: unknown = admin) =>
      api(user).post(`${REGISTRATION_API_PATH}/clients`).send(body);

    beforeEach(() => {
      keycloak.createClient.mockImplementation(async (representation) => ({
        id: 'k10',
        clientId: representation.clientId,
        name: representation.name,
        bearerOnly: false,
        protocol: 'openid-connect',
        standardFlowEnabled: true,
        implicitFlowEnabled: false,
        serviceAccountsEnabled: false,
      }));
    });

    it('creates a public client in the realm with the admin token, and records it', async () => {
      const res = await createClient().expect(201);

      expect(res.body).toEqual({ clientId: 'case-portal', name: 'Case Portal', roles: [] });
      expect(createKeycloak).toHaveBeenCalledWith('acme', 'admin-token');
      expect(keycloak.createClient).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: 'case-portal',
          name: 'Case Portal',
          publicClient: true,
          standardFlowEnabled: true,
          serviceAccountsEnabled: false,
          redirectUris: ['https://case.alberta.ca/*'],
        }),
      );
      expect(recordedActions()).toEqual(['application-registration.client-created']);
      expect(auditService.record.mock.calls[0][1]).toMatchObject({
        tenantId,
        actor: { id: 'u-1', name: 'Jane Admin' },
        resource: { id: 'case-portal' },
        metadata: { clientId: 'case-portal' },
      });
      expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/case-portal.*Jane Admin/), expect.anything());
    });

    it('responds 409 when the realm has a client with the ID', async () => {
      keycloak.createClient.mockRejectedValue(new KeycloakConflictError());

      const res = await createClient({ ...newClient, clientId: 'intake-portal' }).expect(409);
      expect(res.body.errorMessage).toBe("A client with the ID 'intake-portal' already exists.");
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it.each(['urn:ads:platform:case-app', 'adsp-cli', 'account'])(
      'responds 400 for the reserved client ID %s, and does not call Keycloak',
      async (clientId) => {
        const res = await createClient({ ...newClient, clientId }).expect(400);

        expect(res.body.errors).toEqual([
          {
            path: 'clientId',
            message: `The client ID '${clientId}' is reserved for Keycloak or ADSP platform apps. Use a different client ID.`,
          },
        ]);
        expect(keycloak.createClient).not.toHaveBeenCalled();
      },
    );

    it('responds 400 with errors when there is no redirect URI, and does not call Keycloak', async () => {
      const res = await createClient({ ...newClient, redirectUris: [] }).expect(400);

      expect(res.body.errors).toEqual([{ path: 'redirectUris', message: 'Enter at least one redirect URI.' }]);
      expect(keycloak.createClient).not.toHaveBeenCalled();
    });

    it('responds 400 when the redirect URIs are not a list', async () => {
      await createClient({ ...newClient, redirectUris: 'https://case.alberta.ca/*' }).expect(400);
      expect(keycloak.createClient).not.toHaveBeenCalled();
    });

    it('responds 403 that names the create when Keycloak refuses the admin token', async () => {
      keycloak.createClient.mockRejectedValue(new KeycloakAccessError('create'));

      const res = await createClient().expect(403);
      expect(res.body.errorMessage).toContain('create clients and client roles in the realm');
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it('responds 403 to a core adsp-admin, and does not call Keycloak', async () => {
      await createClient(newClient, coreAdmin).expect(403);
      expect(keycloak.createClient).not.toHaveBeenCalled();
    });

    it('responds 403 to a tenant user without the tenant-admin role, and does not call Keycloak', async () => {
      await createClient(newClient, { ...admin, roles: [] }).expect(403);
      expect(keycloak.createClient).not.toHaveBeenCalled();
    });
  });

  describe('POST /clients/:clientId/roles', () => {
    const createRole = (clientId: string, body: Record<string, unknown> = { name: 'clerk' }, user: unknown = admin) =>
      api(user)
        .post(`${REGISTRATION_API_PATH}/clients/${encodeURIComponent(clientId)}/roles`)
        .send(body);

    it('creates the role on the client by its internal id, and records it with the role name', async () => {
      const res = await createRole('intake-portal').expect(201);

      expect(res.body).toEqual({ name: 'clerk' });
      expect(keycloak.createClientRole).toHaveBeenCalledWith('k2', 'clerk');
      expect(recordedActions()).toEqual(['application-registration.client-role-created']);
      expect(auditService.record.mock.calls[0][1]).toMatchObject({
        tenantId,
        actor: { id: 'u-1', name: 'Jane Admin' },
        resource: { id: 'intake-portal' },
        metadata: { clientId: 'intake-portal', role: 'clerk' },
      });
    });

    it('finds a client whose ID contains a slash', async () => {
      await createRole('team/app').expect(201);
      expect(keycloak.createClientRole).toHaveBeenCalledWith('k4', 'clerk');
    });

    it('responds 409 when the client has the role', async () => {
      keycloak.createClientRole.mockRejectedValue(new KeycloakConflictError());

      const res = await createRole('intake-portal', { name: 'applicant' }).expect(409);
      expect(res.body.errorMessage).toBe("The client already has the role 'applicant'.");
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it.each(['account', 'urn:ads:platform:form-admin-app', 'intake-worker', 'missing-app'])(
      'responds 400 for the client %s, which cannot be registered, and creates nothing',
      async (clientId) => {
        await createRole(clientId).expect(400);
        expect(keycloak.createClientRole).not.toHaveBeenCalled();
      },
    );

    it('responds 400 with errors for an empty role name', async () => {
      const res = await createRole('intake-portal', { name: ' ' }).expect(400);

      expect(res.body.errors).toEqual([{ path: 'name', message: 'Enter a role name.' }]);
      expect(keycloak.createClientRole).not.toHaveBeenCalled();
    });

    it('responds 403 that names the create when Keycloak refuses the admin token', async () => {
      keycloak.createClientRole.mockRejectedValue(new KeycloakAccessError('create'));

      const res = await createRole('intake-portal').expect(403);
      expect(res.body.errorMessage).toContain('create clients and client roles in the realm');
    });

    it('responds 403 to a core adsp-admin, and creates nothing', async () => {
      await createRole(PLATFORM_FORM_ADMIN_APP, { name: 'clerk' }, coreAdmin).expect(403);
      expect(keycloak.createClientRole).not.toHaveBeenCalled();
    });

    it('responds 403 to a tenant user without the tenant-admin role, and creates nothing', async () => {
      await createRole('intake-portal', { name: 'clerk' }, { ...admin, roles: [] }).expect(403);
      expect(keycloak.createClientRole).not.toHaveBeenCalled();
    });
  });

  describe('GET /registrations', () => {
    it('returns views sorted by client ID, with client name, client roles and issues', async () => {
      registry = [
        registrationOf('intake-portal', { roles: { applicant: ['formDefinition.read'] } }),
        {
          ...formAdminApp(),
          roles: { 'form-reviewer': ['formDefinition.read', 'x.gone'], old: ['formDefinition.read'] },
        },
        registrationOf('team/app', { registeringTenantId: beta }),
      ];
      const res = await api().get(`${REGISTRATION_API_PATH}/registrations`).expect(200);

      expect(res.body.registrations.map(({ clientId }) => clientId)).toEqual(['form-admin-app', 'intake-portal']);
      expect(res.body.registrations[0]).toEqual({
        ...registry[1],
        clientName: 'Form Admin App',
        clientRoles: ['form-reviewer', 'form-supervisor', 'form-auditor'],
        issues: { clientMissing: false, unknownRoles: ['old'], unknownPermissions: ['x.gone'] },
      });
      expect(res.body.registrations[1].issues).toEqual({
        clientMissing: false,
        unknownRoles: [],
        unknownPermissions: [],
      });
    });

    it('returns a registration whose client was deleted, with clientMissing', async () => {
      registry = [registrationOf('old-app', { enabled: true, roles: { user: ['formDefinition.read'] } })];
      const res = await api().get(`${REGISTRATION_API_PATH}/registrations`).expect(200);

      expect(res.body.registrations[0]).toMatchObject({
        clientId: 'old-app',
        clientRoles: [],
        issues: { clientMissing: true, unknownRoles: [], unknownPermissions: [] },
      });
    });
  });

  describe('GET /registrations/:clientId', () => {
    it.each(['urn:ads:acme:intake-app', 'team/app'])('finds the registration of %s from its encoded ID', async (id) => {
      registry = [registrationOf(id)];
      const res = await api()
        .get(`${REGISTRATION_API_PATH}/registrations/${encodeURIComponent(id)}`)
        .expect(200);
      expect(res.body.clientId).toBe(id);
    });

    it('responds 404 when there is no registration', async () => {
      await api().get(`${REGISTRATION_API_PATH}/registrations/intake-portal`).expect(404);
    });

    it('responds 404 for the name of an inherited object property', async () => {
      await api().get(`${REGISTRATION_API_PATH}/registrations/constructor`).expect(404);
    });

    it('responds 404 for a registration of another tenant', async () => {
      registry = [registrationOf('intake-portal', { registeringTenantId: beta })];
      await api().get(`${REGISTRATION_API_PATH}/registrations/intake-portal`).expect(404);
    });
  });

  describe('POST /registrations', () => {
    const create = (body: Record<string, unknown>) => api().post(`${REGISTRATION_API_PATH}/registrations`).send(body);

    it('stores a new registration that is off, and records the change', async () => {
      const res = await create({
        clientId: 'intake-portal',
        roles: { applicant: ['formDefinition.read', 'formDefinition.read'], unused: [] },
      }).expect(201);

      const saved = {
        registeringTenantId: acme,
        tenantScope: { type: 'selected', tenantIds: [acme] },
        clientId: 'intake-portal',
        enabled: false,
        roles: { applicant: ['formDefinition.read'] },
        lastChange: { userId: 'u-1', userName: 'Jane Admin', at: now.toISOString() },
      };
      expect(stored(acme, 'intake-portal')).toEqual(saved);
      expect(res.body).toMatchObject({ ...saved, clientName: 'Intake Portal', clientRoles: ['applicant'] });
      expect(recordedActions()).toEqual(['application-registration.created']);
      expect(auditService.record.mock.calls[0][1]).toMatchObject({
        tenantId,
        resource: { type: 'application-registration', id: 'intake-portal', name: 'intake-portal' },
      });
      expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/intake-portal.*Jane Admin/), expect.anything());
    });

    it('responds 409 when the client already has a registration', async () => {
      await create({ clientId: 'form-admin-app', roles: {} }).expect(409);
      expect(registry).toEqual([formAdminApp()]);
    });

    it.each([{ type: 'all' }, { type: 'selected', tenantIds: [beta] }, { type: 'selected', tenantIds: [] }])(
      "responds 400 when a tenant admin's create names the scope %j, and stores nothing",
      async (tenantScope) => {
        await create({ clientId: 'intake-portal', roles: {}, tenantScope }).expect(400);
        expect(stored(acme, 'intake-portal')).toBeUndefined();
      },
    );

    it("accepts a tenant admin's create that names its own tenant as the scope", async () => {
      await create({
        clientId: 'intake-portal',
        roles: {},
        tenantScope: { type: 'selected', tenantIds: [acme] },
      }).expect(201);
      expect(stored(acme, 'intake-portal').tenantScope).toEqual({ type: 'selected', tenantIds: [acme] });
    });

    it('stores a core registration that applies in no tenant when the core admin names no scope', async () => {
      const res = await api(coreAdmin)
        .post(`${REGISTRATION_API_PATH}/registrations`)
        .send({ clientId: 'urn:ads:platform:tenant-admin-app', roles: {} })
        .expect(201);

      expect(stored(core, 'urn:ads:platform:tenant-admin-app').tenantScope).toEqual({
        type: 'selected',
        tenantIds: [],
      });
      expect(res.body.registeringTenantId).toBe(core);
    });

    it('logs a core registration change with its scope, and sends no audit event, which needs a tenant', async () => {
      await api(coreAdmin)
        .post(`${REGISTRATION_API_PATH}/registrations`)
        .send({ clientId: 'urn:ads:platform:tenant-admin-app', roles: {}, tenantScope: { type: 'all' } })
        .expect(201);

      expect(auditService.record).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringMatching(/urn:ads:platform:tenant-admin-app.*Core Admin.*Scope: all tenants/),
        expect.anything(),
      );
    });

    it.each([
      {},
      { type: 'selected' },
      { type: 'all', tenantIds: [acme] },
      { type: 'selected', tenantIds: [acme], note: 'x' },
      { type: 'selected', tenantIds: [acme, acme] },
      { type: 'selected', tenantIds: [''] },
      { type: 'some' },
      'all',
    ])('responds 400 when the tenant scope is %j, and stores nothing', async (tenantScope) => {
      await api(coreAdmin)
        .post(`${REGISTRATION_API_PATH}/registrations`)
        .send({ clientId: 'urn:ads:platform:tenant-admin-app', roles: {}, tenantScope })
        .expect(400);
      expect(stored(core, 'urn:ads:platform:tenant-admin-app')).toBeUndefined();
    });

    it('stores the scope that a core admin names', async () => {
      await api(coreAdmin)
        .post(`${REGISTRATION_API_PATH}/registrations`)
        .send({ clientId: 'urn:ads:platform:tenant-admin-app', roles: {}, tenantScope: { type: 'all' } })
        .expect(201);
      expect(stored(core, 'urn:ads:platform:tenant-admin-app').tenantScope).toEqual({ type: 'all' });
    });

    it('responds 409 when a core registration of the client applies in the tenant, and stores nothing', async () => {
      const coreRegistration = { ...formAdminApp(), registeringTenantId: core, tenantScope: { type: 'all' as const } };
      registry = [coreRegistration];
      const res = await create({ clientId: 'form-admin-app', roles: {} }).expect(409);
      expect(res.body.errorMessage).toContain('form-admin-app');
      expect(registry).toEqual([coreRegistration]);
    });

    it('stores a tenant registration of a client whose core registration applies in other tenants', async () => {
      registry = [
        { ...formAdminApp(), registeringTenantId: core, tenantScope: { type: 'selected', tenantIds: [beta] } },
      ];
      await create({ clientId: 'form-admin-app', roles: {} }).expect(201);
      expect(registry.map(({ registeringTenantId }) => registeringTenantId)).toEqual([core, acme]);
    });

    it('responds 400 when a core admin registers a client whose ID is not reserved, and stores nothing', async () => {
      const res = await api(coreAdmin)
        .post(`${REGISTRATION_API_PATH}/registrations`)
        .send({ clientId: 'form-admin-app', roles: {}, tenantScope: { type: 'all' } })
        .expect(400);
      expect(res.body.errorMessage).toContain("Client 'form-admin-app' cannot be registered.");
      expect(stored(core, 'form-admin-app')).toBeUndefined();
    });

    it('responds 409 when a core create applies in a tenant that registered the client', async () => {
      registry = [registrationOf('urn:ads:platform:tenant-admin-app', { registeringTenantId: beta })];
      await api(coreAdmin)
        .post(`${REGISTRATION_API_PATH}/registrations`)
        .send({ clientId: 'urn:ads:platform:tenant-admin-app', roles: {}, tenantScope: { type: 'all' } })
        .expect(409);
      expect(stored(core, 'urn:ads:platform:tenant-admin-app')).toBeUndefined();
    });

    it.each([[`${'urn:ads:platform:tenant-service:v2:/tenants/'}ghost`], ['not-a-tenant-id']])(
      'responds 400 when a core scope names the unknown tenant %s, and stores nothing',
      async (unknown) => {
        const res = await api(coreAdmin)
          .post(`${REGISTRATION_API_PATH}/registrations`)
          .send({
            clientId: 'urn:ads:platform:tenant-admin-app',
            roles: {},
            tenantScope: { type: 'selected', tenantIds: [acme, unknown] },
          })
          .expect(400);
        expect(res.body.errorMessage).toContain(unknown);
        expect(stored(core, 'urn:ads:platform:tenant-admin-app')).toBeUndefined();
      },
    );

    it.each(['intake-api', 'intake-worker', 'urn:ads:platform:tenant-admin-app', 'ghost-app'])(
      'responds 400 for the client %s that cannot be registered',
      async (clientId) => {
        await create({ clientId, roles: {} }).expect(400);
        expect(stored(acme, clientId)).toBeUndefined();
      },
    );

    it('responds 400 with errors for a role that the client does not have', async () => {
      const res = await create({ clientId: 'intake-portal', roles: { ghost: ['formDefinition.read'] } }).expect(400);
      expect(res.body.errors).toEqual([{ path: 'roles.ghost', message: "Role 'ghost' is not a role of the client." }]);
      expect(registry).toEqual([formAdminApp()]);
    });

    it('responds 400 for any permission when no catalogue revision is active', async () => {
      getActiveCatalogue.mockResolvedValue(emptyCatalogue());
      await create({ clientId: 'intake-portal', roles: { applicant: ['formDefinition.read'] } }).expect(400);
      expect(registry).toEqual([formAdminApp()]);
    });

    it('responds 400 when the client ID is missing', async () => {
      await create({ roles: {} }).expect(400);
    });

    it.each([{ applicant: 5 }, { applicant: {} }, { applicant: ['formDefinition.read', 5] }])(
      'responds 400 when roles is %j',
      async (roles) => {
        await create({ clientId: 'intake-portal', roles }).expect(400);
        expect(registry).toEqual([formAdminApp()]);
      },
    );

    it('records the created mappings in the change set', async () => {
      await create({ clientId: 'intake-portal', roles: { applicant: ['formDefinition.read'] } }).expect(201);
      expect(auditService.record.mock.calls[0][1].changeSet).toEqual({
        before: null,
        after: {
          enabled: false,
          roles: { applicant: ['formDefinition.read'] },
          tenantScope: { type: 'selected', tenantIds: [acme] },
        },
      });
    });
  });

  describe('PUT /registrations/:clientId', () => {
    const update = (body: Record<string, unknown>, clientId = 'form-admin-app') =>
      api()
        .put(`${REGISTRATION_API_PATH}/registrations/${encodeURIComponent(clientId)}`)
        .send(body);

    it('replaces the roles, keeps it on, and records the change set', async () => {
      const res = await update({
        enabled: true,
        roles: { 'form-reviewer': ['formDefinition.read', 'formDefinition.create'] },
        expectedLastChangeAt: earlier,
      }).expect(200);

      expect(stored(acme, 'form-admin-app')).toEqual({
        registeringTenantId: acme,
        tenantScope: { type: 'selected', tenantIds: [acme] },
        clientId: 'form-admin-app',
        enabled: true,
        roles: { 'form-reviewer': ['formDefinition.read', 'formDefinition.create'] },
        lastChange: { userId: 'u-1', userName: 'Jane Admin', at: now.toISOString() },
      });
      expect(res.body.lastChange.at).toBe(now.toISOString());
      expect(recordedActions()).toEqual(['application-registration.updated']);
      expect(auditService.record.mock.calls[0][1].changeSet).toEqual({
        before: {
          enabled: true,
          roles: { 'form-reviewer': ['formDefinition.read'] },
          tenantScope: { type: 'selected', tenantIds: [acme] },
        },
        after: {
          enabled: true,
          roles: { 'form-reviewer': ['formDefinition.read', 'formDefinition.create'] },
          tenantScope: { type: 'selected', tenantIds: [acme] },
        },
      });
    });

    it('records disabled when the registration is turned off', async () => {
      await update({ enabled: false, roles: formAdminApp().roles, expectedLastChangeAt: earlier }).expect(200);
      expect(recordedActions()).toEqual(['application-registration.updated', 'application-registration.disabled']);
    });

    it('records enabled when the registration is turned on', async () => {
      registry[0].enabled = false;
      await update({ enabled: true, roles: formAdminApp().roles, expectedLastChangeAt: earlier }).expect(200);
      expect(recordedActions()).toEqual(['application-registration.updated', 'application-registration.enabled']);
    });

    it('responds 404 when there is no registration', async () => {
      await update({ enabled: false, roles: {}, expectedLastChangeAt: null }, 'intake-portal').expect(404);
    });

    it('responds 404 for a registration of another tenant, and leaves it unchanged', async () => {
      const other = registrationOf('intake-portal', { registeringTenantId: beta });
      registry = [other];
      await update({ enabled: false, roles: {}, expectedLastChangeAt: null }, 'intake-portal').expect(404);
      expect(registry).toEqual([other]);
    });

    it("responds 400 when a tenant admin's update names another scope, and leaves it unchanged", async () => {
      await update({
        enabled: true,
        roles: formAdminApp().roles,
        expectedLastChangeAt: earlier,
        tenantScope: { type: 'all' },
      }).expect(400);
      expect(registry).toEqual([formAdminApp()]);
    });

    it("accepts a tenant admin's update that names its own tenant as the scope", async () => {
      await update({
        enabled: true,
        roles: formAdminApp().roles,
        expectedLastChangeAt: earlier,
        tenantScope: { type: 'selected', tenantIds: [acme] },
      }).expect(200);
    });

    it('responds 400 for an update of a client that cannot be registered in the tenant', async () => {
      registry = [registrationOf('urn:ads:platform:tenant-admin-app', { lastChange: formAdminApp().lastChange })];
      await update(
        { enabled: false, roles: {}, expectedLastChangeAt: earlier },
        'urn:ads:platform:tenant-admin-app',
      ).expect(400);
    });

    it('responds 409 when a core update widens the scope to a tenant that registered the client', async () => {
      // Data stored before the reserved-ID rule, or under other reserved IDs: the overlap check still applies.
      const coreRegistration = coreFormAdminApp({ type: 'selected', tenantIds: [] });
      const betaRegistration = registrationOf(PLATFORM_FORM_ADMIN_APP, { registeringTenantId: beta });
      registry = [coreRegistration, betaRegistration];
      await api(coreAdmin)
        .put(`${REGISTRATION_API_PATH}/registrations/${encodeURIComponent(PLATFORM_FORM_ADMIN_APP)}`)
        .send({
          enabled: true,
          roles: formAdminApp().roles,
          expectedLastChangeAt: earlier,
          tenantScope: { type: 'selected', tenantIds: [beta] },
        })
        .expect(409);
      expect(registry).toEqual([coreRegistration, betaRegistration]);
    });

    it('accepts a core update that keeps the same scope, which is no overlap with itself', async () => {
      registry = [coreFormAdminApp({ type: 'all' })];
      await api(coreAdmin)
        .put(`${REGISTRATION_API_PATH}/registrations/${encodeURIComponent(PLATFORM_FORM_ADMIN_APP)}`)
        .send({
          enabled: true,
          roles: formAdminApp().roles,
          expectedLastChangeAt: earlier,
          tenantScope: { type: 'all' },
        })
        .expect(200);
    });

    it('stores the new scope of a core registration', async () => {
      registry = [coreFormAdminApp({ type: 'selected', tenantIds: [] })];
      await api(coreAdmin)
        .put(`${REGISTRATION_API_PATH}/registrations/${encodeURIComponent(PLATFORM_FORM_ADMIN_APP)}`)
        .send({
          enabled: true,
          roles: formAdminApp().roles,
          expectedLastChangeAt: earlier,
          tenantScope: { type: 'selected', tenantIds: [acme, beta] },
        })
        .expect(200);
      expect(stored(core, PLATFORM_FORM_ADMIN_APP).tenantScope).toEqual({ type: 'selected', tenantIds: [acme, beta] });
    });

    it('responds 409 when the registration changed after it was read', async () => {
      await update({
        enabled: true,
        roles: formAdminApp().roles,
        expectedLastChangeAt: '2026-12-01T00:00:00.000Z',
      }).expect(409);
      expect(registry).toEqual([formAdminApp()]);
    });

    it('responds 409 when the client expected a never-saved registration', async () => {
      await update({ enabled: true, roles: formAdminApp().roles, expectedLastChangeAt: null }).expect(409);
    });

    it('responds 400 when it turns on with no mapped permission', async () => {
      const res = await update({ enabled: true, roles: {}, expectedLastChangeAt: earlier }).expect(400);
      expect(res.body.errors).toEqual([
        { path: 'enabled', message: 'A registration can be turned on only when at least one role has a permission.' },
      ]);
    });

    it('responds 400 when the client was deleted from the realm', async () => {
      registry = [registrationOf('old-app', { lastChange: formAdminApp().lastChange })];
      await update({ enabled: false, roles: {}, expectedLastChangeAt: earlier }, 'old-app').expect(400);
    });

    it('responds 400 when a role value is not a list', async () => {
      await update({ enabled: false, roles: { 'form-reviewer': {} }, expectedLastChangeAt: earlier }).expect(400);
      expect(registry).toEqual([formAdminApp()]);
    });

    it('responds 400 when expectedLastChangeAt is missing', async () => {
      await update({ enabled: true, roles: formAdminApp().roles }).expect(400);
    });
  });

  describe('DELETE /registrations/:clientId', () => {
    it('deletes the registration and records the change', async () => {
      await api().delete(`${REGISTRATION_API_PATH}/registrations/form-admin-app`).expect(204);
      expect(stored(acme, 'form-admin-app')).toBeUndefined();
      expect(recordedActions()).toEqual(['application-registration.deleted']);
      expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/form-admin-app.*Jane Admin/), expect.anything());
    });

    it('responds 404 when there is no registration', async () => {
      await api().delete(`${REGISTRATION_API_PATH}/registrations/intake-portal`).expect(404);
      expect(registry).toEqual([formAdminApp()]);
    });

    it('responds 404 for the name of an inherited object property, and records nothing', async () => {
      await api().delete(`${REGISTRATION_API_PATH}/registrations/constructor`).expect(404);
      expect(registry).toEqual([formAdminApp()]);
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it('responds 404 for a registration of another tenant, and leaves it in place', async () => {
      const other = registrationOf('intake-portal', { registeringTenantId: beta });
      registry = [other];
      await api().delete(`${REGISTRATION_API_PATH}/registrations/intake-portal`).expect(404);
      expect(registry).toEqual([other]);
    });

    it('records the deleted mappings in the change set', async () => {
      await api().delete(`${REGISTRATION_API_PATH}/registrations/form-admin-app`).expect(204);
      expect(auditService.record.mock.calls[0][1].changeSet).toEqual({
        before: {
          enabled: true,
          roles: { 'form-reviewer': ['formDefinition.read'] },
          tenantScope: { type: 'selected', tenantIds: [acme] },
        },
        after: null,
      });
    });
  });
});
