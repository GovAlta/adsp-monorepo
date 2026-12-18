import { adspId } from '@abgov/adsp-service-sdk';
import { createErrorHandler } from '@core-services/core-common';
import { assertRolesDocumented, createDocumentedResponseRecorder } from '@core-services/core-common/testing';
import { ApplicationRegistration, TENANT_ADMIN_ROLE } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import * as express from 'express';
import { join } from 'path';
import * as request from 'supertest';
import { KeycloakAccessError, KeycloakConflictError } from './keycloak';
import { createRegistrationRouter, REGISTRATION_API_PATH } from './router';
import type { RegistrationStore } from './store';

// Verifies the statuses documented in router.swagger.yml by sending requests through the registration router as
// mounted in the service, with the real error handler.
describe('application registration router documented behaviour', () => {
  const swaggerFile = join(__dirname, 'router.swagger.yml');
  const documented = createDocumentedResponseRecorder(swaggerFile);
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/acme`;
  const tenant = { id: tenantId, name: 'acme', realm: 'acme' };
  const admin = {
    id: 'u-1',
    name: 'Jane Admin',
    isCore: false,
    tenantId,
    roles: [TENANT_ADMIN_ROLE],
    token: { bearer: 't' },
  };
  const at = '2026-12-09T10:00:00.000Z';
  const stored = (): ApplicationRegistration[] => [
    {
      registeringTenantId: tenantId.toString(),
      tenantScope: { type: 'selected', tenantIds: [tenantId.toString()] },
      clientId: 'form-admin-app',
      enabled: false,
      roles: { 'form-reviewer': ['formDefinition.read'] },
      lastChange: { userId: 'u-0', userName: 'Earlier Admin', at },
    },
  ];

  const store: jest.Mocked<RegistrationStore> = { list: jest.fn(), change: jest.fn(), registry: jest.fn() };
  const keycloak = {
    listClients: jest.fn(),
    listClientRoles: jest.fn(),
    createClient: jest.fn(),
    createClientRole: jest.fn(),
  };

  function createApp(user: unknown = admin) {
    const app = express();
    app.use(documented.middleware);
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
        getActiveCatalogue: jest.fn().mockResolvedValue(formCatalogue()),
        createKeycloak: () => keycloak,
        auditService: { record: jest.fn() },
        tenantExists: jest.fn().mockResolvedValue(true),
      }),
    );
    app.use(createErrorHandler(logger as never));
    return app;
  }
  const api = (user: unknown = admin) => request(createApp(user));
  const outsider = { ...admin, roles: [] };

  beforeEach(() => {
    jest.resetAllMocks();
    store.list.mockImplementation(async () => stored());
    store.change.mockImplementation(async (_registeringTenantId, clientId, apply) =>
      apply(
        stored().find((registration) => registration.clientId === clientId),
        stored(),
      ),
    );
    keycloak.listClients.mockResolvedValue([
      {
        id: 'k1',
        clientId: 'form-admin-app',
        name: 'Form Admin App',
        bearerOnly: false,
        protocol: 'openid-connect',
        standardFlowEnabled: true,
        implicitFlowEnabled: false,
        serviceAccountsEnabled: false,
      },
      {
        id: 'k2',
        clientId: 'intake-portal',
        name: 'Intake Portal',
        bearerOnly: false,
        protocol: 'openid-connect',
        standardFlowEnabled: true,
        implicitFlowEnabled: false,
        serviceAccountsEnabled: false,
      },
    ]);
    keycloak.listClientRoles.mockResolvedValue(['form-reviewer', 'applicant']);
  });

  afterEach(async () => {
    await documented.assertDocumented();
  });

  it('documents x-adsp-roles in the expected form', () => {
    expect(() => assertRolesDocumented(swaggerFile)).not.toThrow();
  });

  it('GET /catalogue', async () => {
    await api().get(`${REGISTRATION_API_PATH}/catalogue`).expect(200);
    await api(outsider).get(`${REGISTRATION_API_PATH}/catalogue`).expect(403);
  });

  it('GET /clients', async () => {
    await api().get(`${REGISTRATION_API_PATH}/clients`).expect(200);
    await api(outsider).get(`${REGISTRATION_API_PATH}/clients`).expect(403);
  });

  it('POST /clients', async () => {
    const path = `${REGISTRATION_API_PATH}/clients`;
    const body = { clientId: 'case-portal', name: 'Case Portal', redirectUris: ['https://case.alberta.ca/*'] };
    keycloak.createClient.mockResolvedValueOnce({ id: 'k3', clientId: 'case-portal' });
    await api().post(path).send(body).expect(201);
    await api()
      .post(path)
      .send({ ...body, clientId: 'urn:ads:platform:case-app' })
      .expect(400);
    await api(outsider).post(path).send(body).expect(403);
    keycloak.createClient.mockRejectedValueOnce(new KeycloakAccessError('create'));
    await api().post(path).send(body).expect(403);
    keycloak.createClient.mockRejectedValueOnce(new KeycloakConflictError());
    await api().post(path).send(body).expect(409);
  });

  it('POST /clients/{clientId}/roles', async () => {
    const path = `${REGISTRATION_API_PATH}/clients/intake-portal/roles`;
    await api().post(path).send({ name: 'clerk' }).expect(201);
    await api().post(path).send({ name: '' }).expect(400);
    await api(outsider).post(path).send({ name: 'clerk' }).expect(403);
    keycloak.createClientRole.mockRejectedValueOnce(new KeycloakConflictError());
    await api().post(path).send({ name: 'applicant' }).expect(409);
  });

  it('GET /registrations', async () => {
    await api().get(`${REGISTRATION_API_PATH}/registrations`).expect(200);
    await api(outsider).get(`${REGISTRATION_API_PATH}/registrations`).expect(403);
  });

  it('GET /registrations/{clientId}', async () => {
    await api().get(`${REGISTRATION_API_PATH}/registrations/form-admin-app`).expect(200);
    await api(outsider).get(`${REGISTRATION_API_PATH}/registrations/form-admin-app`).expect(403);
    await api().get(`${REGISTRATION_API_PATH}/registrations/intake-portal`).expect(404);
  });

  it('POST /registrations', async () => {
    const path = `${REGISTRATION_API_PATH}/registrations`;
    await api()
      .post(path)
      .send({ clientId: 'intake-portal', roles: { applicant: ['formDefinition.read'] } })
      .expect(201);
    await api()
      .post(path)
      .send({ clientId: 'intake-portal', roles: { ghost: ['formDefinition.read'] } })
      .expect(400);
    await api(outsider).post(path).send({ clientId: 'intake-portal', roles: {} }).expect(403);
    await api().post(path).send({ clientId: 'form-admin-app', roles: {} }).expect(409);
  });

  it('PUT /registrations/{clientId}', async () => {
    const path = `${REGISTRATION_API_PATH}/registrations/form-admin-app`;
    const roles = { 'form-reviewer': ['formDefinition.read'] };
    await api().put(path).send({ enabled: true, roles, expectedLastChangeAt: at }).expect(200);
    await api().put(path).send({ enabled: true, roles: {}, expectedLastChangeAt: at }).expect(400);
    await api(outsider).put(path).send({ enabled: true, roles, expectedLastChangeAt: at }).expect(403);
    await api()
      .put(`${REGISTRATION_API_PATH}/registrations/intake-portal`)
      .send({ enabled: false, roles: {}, expectedLastChangeAt: null })
      .expect(404);
    await api().put(path).send({ enabled: true, roles, expectedLastChangeAt: null }).expect(409);
  });

  it('DELETE /registrations/{clientId}', async () => {
    await api().delete(`${REGISTRATION_API_PATH}/registrations/form-admin-app`).expect(204);
    await api(outsider).delete(`${REGISTRATION_API_PATH}/registrations/form-admin-app`).expect(403);
    await api().delete(`${REGISTRATION_API_PATH}/registrations/intake-portal`).expect(404);
  });
});
