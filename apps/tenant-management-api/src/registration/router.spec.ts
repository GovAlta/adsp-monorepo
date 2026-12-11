import { adspId } from '@abgov/adsp-service-sdk';
import { createErrorHandler } from '@core-services/core-common';
import {
  ApplicationRegistration,
  ApplicationRegistrations,
  emptyCatalogue,
  TENANT_ADMIN_ROLE,
} from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import * as express from 'express';
import * as request from 'supertest';
import { KeycloakAccessError, RealmClient, RegistrationKeycloak } from './keycloak';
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
  ];

  const formAdminApp = (): ApplicationRegistration => ({
    clientId: 'form-admin-app',
    enabled: true,
    roles: { 'form-reviewer': ['formDefinition.read'] },
    lastChange: { userId: 'u-0', userName: 'Earlier Admin', at: earlier },
  });

  let registrations: ApplicationRegistrations;
  const store: jest.Mocked<RegistrationStore> = { getAll: jest.fn(), save: jest.fn(), delete: jest.fn() };
  const keycloak: jest.Mocked<RegistrationKeycloak> = { listClients: jest.fn(), listClientRoles: jest.fn() };
  const createKeycloak = jest.fn(() => keycloak);
  const getActiveCatalogue = jest.fn();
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
    registrations = { 'form-admin-app': formAdminApp() };
    store.getAll.mockImplementation(async () => registrations);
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
  });

  describe('access', () => {
    it('refuses a core user', async () => {
      const res = await api({ ...admin, isCore: true }).get(`${REGISTRATION_API_PATH}/registrations`);
      expect(res.status).toBe(403);
      expect(store.getAll).not.toHaveBeenCalled();
    });

    it('refuses a tenant user without the tenant-admin role', async () => {
      const res = await api({ ...admin, roles: ['urn:ads:platform:configuration-service:configuration-admin'] }).get(
        `${REGISTRATION_API_PATH}/registrations`,
      );
      expect(res.status).toBe(403);
      expect(store.getAll).not.toHaveBeenCalled();
    });

    it('uses only the tenant and realm of the request, with the admin token', async () => {
      await api().get(`${REGISTRATION_API_PATH}/registrations`).expect(200);
      expect(store.getAll).toHaveBeenCalledWith(tenantId);
      expect(createKeycloak).toHaveBeenCalledWith('acme', 'admin-token');
    });

    it('responds 403 when Keycloak refuses the admin token', async () => {
      keycloak.listClients.mockRejectedValue(new KeycloakAccessError());
      const res = await api().get(`${REGISTRATION_API_PATH}/registrations`);
      expect(res.status).toBe(403);
    });
  });

  describe('GET /catalogue', () => {
    it('returns the active catalogue without endpoints and lastChange', async () => {
      getActiveCatalogue.mockResolvedValue({
        ...formCatalogue(),
        lastChange: { userId: 'a', userName: 'ADSP Admin', at: earlier },
      });
      const res = await api().get(`${REGISTRATION_API_PATH}/catalogue`).expect(200);

      expect(res.body.groups).toEqual(formCatalogue().groups);
      expect(res.body.lastChange).toBeUndefined();
      expect(res.body.permissions[0]).toEqual({
        id: 'formDefinition.read',
        name: 'View form definitions',
        description: 'Retrieve existing form definitions.',
        service: 'urn:ads:platform:form-service',
        group: 'formDefinitions',
      });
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
  });

  describe('GET /registrations', () => {
    it('returns views sorted by client ID, with client name, client roles and issues', async () => {
      registrations = {
        'form-admin-app': {
          ...formAdminApp(),
          roles: { 'form-reviewer': ['formDefinition.read', 'x.gone'], old: ['formDefinition.read'] },
        },
        'intake-portal': { clientId: 'intake-portal', enabled: false, roles: { applicant: ['formDefinition.read'] } },
      };
      const res = await api().get(`${REGISTRATION_API_PATH}/registrations`).expect(200);

      expect(res.body.registrations.map(({ clientId }) => clientId)).toEqual(['form-admin-app', 'intake-portal']);
      expect(res.body.registrations[0]).toEqual({
        ...registrations['form-admin-app'],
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
      registrations = { 'old-app': { clientId: 'old-app', enabled: true, roles: { user: ['formDefinition.read'] } } };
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
      registrations = { [id]: { clientId: id, enabled: false, roles: {} } };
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
  });

  describe('POST /registrations', () => {
    const create = (body: Record<string, unknown>) => api().post(`${REGISTRATION_API_PATH}/registrations`).send(body);

    it('stores a new registration that is off, and records the change', async () => {
      const res = await create({
        clientId: 'intake-portal',
        roles: { applicant: ['formDefinition.read', 'formDefinition.read'], unused: [] },
      }).expect(201);

      const saved = {
        clientId: 'intake-portal',
        enabled: false,
        roles: { applicant: ['formDefinition.read'] },
        lastChange: { userId: 'u-1', userName: 'Jane Admin', at: now.toISOString() },
      };
      expect(store.save).toHaveBeenCalledWith(tenantId, saved);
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
      expect(store.save).not.toHaveBeenCalled();
    });

    it.each(['intake-api', 'intake-worker', 'urn:ads:platform:tenant-admin-app', 'ghost-app'])(
      'responds 400 for the client %s that cannot be registered',
      async (clientId) => {
        await create({ clientId, roles: {} }).expect(400);
        expect(store.save).not.toHaveBeenCalled();
      },
    );

    it('responds 400 with errors for a role that the client does not have', async () => {
      const res = await create({ clientId: 'intake-portal', roles: { ghost: ['formDefinition.read'] } }).expect(400);
      expect(res.body.errors).toEqual([{ path: 'roles.ghost', message: "Role 'ghost' is not a role of the client." }]);
      expect(store.save).not.toHaveBeenCalled();
    });

    it('responds 400 for any permission when no catalogue revision is active', async () => {
      getActiveCatalogue.mockResolvedValue(emptyCatalogue());
      await create({ clientId: 'intake-portal', roles: { applicant: ['formDefinition.read'] } }).expect(400);
      expect(store.save).not.toHaveBeenCalled();
    });

    it('responds 400 when the client ID is missing', async () => {
      await create({ roles: {} }).expect(400);
    });

    it.each([{ applicant: 5 }, { applicant: {} }, { applicant: ['formDefinition.read', 5] }])(
      'responds 400 when roles is %j',
      async (roles) => {
        await create({ clientId: 'intake-portal', roles }).expect(400);
        expect(store.save).not.toHaveBeenCalled();
      },
    );

    it('records the created mappings in the change set', async () => {
      await create({ clientId: 'intake-portal', roles: { applicant: ['formDefinition.read'] } }).expect(201);
      expect(auditService.record.mock.calls[0][1].changeSet).toEqual({
        before: null,
        after: { enabled: false, roles: { applicant: ['formDefinition.read'] } },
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

      expect(store.save).toHaveBeenCalledWith(tenantId, {
        clientId: 'form-admin-app',
        enabled: true,
        roles: { 'form-reviewer': ['formDefinition.read', 'formDefinition.create'] },
        lastChange: { userId: 'u-1', userName: 'Jane Admin', at: now.toISOString() },
      });
      expect(res.body.lastChange.at).toBe(now.toISOString());
      expect(recordedActions()).toEqual(['application-registration.updated']);
      expect(auditService.record.mock.calls[0][1].changeSet).toEqual({
        before: { enabled: true, roles: { 'form-reviewer': ['formDefinition.read'] } },
        after: { enabled: true, roles: { 'form-reviewer': ['formDefinition.read', 'formDefinition.create'] } },
      });
    });

    it('records disabled when the registration is turned off', async () => {
      await update({ enabled: false, roles: formAdminApp().roles, expectedLastChangeAt: earlier }).expect(200);
      expect(recordedActions()).toEqual(['application-registration.updated', 'application-registration.disabled']);
    });

    it('records enabled when the registration is turned on', async () => {
      registrations['form-admin-app'].enabled = false;
      await update({ enabled: true, roles: formAdminApp().roles, expectedLastChangeAt: earlier }).expect(200);
      expect(recordedActions()).toEqual(['application-registration.updated', 'application-registration.enabled']);
    });

    it('responds 404 when there is no registration', async () => {
      await update({ enabled: false, roles: {}, expectedLastChangeAt: null }, 'intake-portal').expect(404);
    });

    it('responds 409 when the registration changed after it was read', async () => {
      await update({
        enabled: true,
        roles: formAdminApp().roles,
        expectedLastChangeAt: '2026-12-01T00:00:00.000Z',
      }).expect(409);
      expect(store.save).not.toHaveBeenCalled();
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
      registrations = {
        'old-app': { clientId: 'old-app', enabled: false, roles: {}, lastChange: formAdminApp().lastChange },
      };
      await update({ enabled: false, roles: {}, expectedLastChangeAt: earlier }, 'old-app').expect(400);
    });

    it('responds 400 when a role value is not a list', async () => {
      await update({ enabled: false, roles: { 'form-reviewer': {} }, expectedLastChangeAt: earlier }).expect(400);
      expect(store.save).not.toHaveBeenCalled();
    });

    it('responds 400 when expectedLastChangeAt is missing', async () => {
      await update({ enabled: true, roles: formAdminApp().roles }).expect(400);
    });
  });

  describe('DELETE /registrations/:clientId', () => {
    it('deletes the registration and records the change', async () => {
      await api().delete(`${REGISTRATION_API_PATH}/registrations/form-admin-app`).expect(204);
      expect(store.delete).toHaveBeenCalledWith(tenantId, 'form-admin-app');
      expect(recordedActions()).toEqual(['application-registration.deleted']);
      expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/form-admin-app.*Jane Admin/), expect.anything());
    });

    it('responds 404 when there is no registration', async () => {
      await api().delete(`${REGISTRATION_API_PATH}/registrations/intake-portal`).expect(404);
      expect(store.delete).not.toHaveBeenCalled();
    });

    it('responds 404 for the name of an inherited object property, and records nothing', async () => {
      await api().delete(`${REGISTRATION_API_PATH}/registrations/constructor`).expect(404);
      expect(store.delete).not.toHaveBeenCalled();
      expect(auditService.record).not.toHaveBeenCalled();
    });

    it('records the deleted mappings in the change set', async () => {
      await api().delete(`${REGISTRATION_API_PATH}/registrations/form-admin-app`).expect(204);
      expect(auditService.record.mock.calls[0][1].changeSet).toEqual({
        before: { enabled: true, roles: { 'form-reviewer': ['formDefinition.read'] } },
        after: null,
      });
    });
  });
});
