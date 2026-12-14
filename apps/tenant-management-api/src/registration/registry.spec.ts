import { adspId } from '@abgov/adsp-service-sdk';
import { createErrorHandler } from '@core-services/core-common';
import { createDocumentedResponseRecorder } from '@core-services/core-common/testing';
import { ADSP_ADMIN_ROLE, ApplicationRegistration, TENANT_ADMIN_ROLE } from '@core-services/permission-catalogue';
import * as express from 'express';
import { join } from 'path';
import * as request from 'supertest';
import { createRegistryRouter, REGISTRY_READER_ROLE } from './registry';
import { REGISTRATION_API_PATH } from './router';

describe('createRegistryRouter', () => {
  const documented = createDocumentedResponseRecorder(join(__dirname, 'router.swagger.yml'));
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/acme`;
  const proxyAccount = { id: 'p-1', name: 'service-account-adsp-proxy', isCore: true, roles: [REGISTRY_READER_ROLE] };
  const registrations: ApplicationRegistration[] = [
    {
      registeringTenantId: tenantId.toString(),
      tenantScope: { type: 'selected', tenantIds: [tenantId.toString()] },
      clientId: 'intake-portal',
      enabled: true,
      roles: { applicant: ['form.read'] },
    },
    {
      registeringTenantId: 'core',
      tenantScope: { type: 'all' },
      clientId: 'urn:ads:platform:tenant-admin-app',
      enabled: false,
      roles: {},
    },
  ];
  const store = { registry: jest.fn() };

  function createApp(user: unknown) {
    const app = express();
    app.use(documented.middleware);
    app.use((req, _res, next) => {
      req.user = user as never;
      next();
    });
    app.use(REGISTRATION_API_PATH, createRegistryRouter({ store }));
    app.use(createErrorHandler(logger as never));
    return app;
  }
  const get = (user: unknown) => request(createApp(user)).get(`${REGISTRATION_API_PATH}/registry`);

  beforeEach(() => {
    store.registry.mockReset();
    store.registry.mockResolvedValue({ revision: 7, registrations });
  });

  afterEach(async () => {
    await documented.assertDocumented();
  });

  it('returns every registration of every tenant with the revision, to a core account with the reader role', async () => {
    const res = await get(proxyAccount).expect(200);

    expect(res.body).toEqual({ revision: 7, registrations });
    expect(res.headers.etag).toBeTruthy();
  });

  it('responds 304 with no body when the registry is unchanged since the ETag', async () => {
    const first = await get(proxyAccount).expect(200);

    const res = await get(proxyAccount).set('If-None-Match', first.headers.etag).expect(304);

    expect(res.text).toBe('');
  });

  it.each([
    ['a core admin with only adsp-admin', { id: 'c-1', name: 'Core Admin', isCore: true, roles: [ADSP_ADMIN_ROLE] }],
    ['a tenant admin', { id: 'u-1', name: 'Jane Admin', isCore: false, tenantId, roles: [TENANT_ADMIN_ROLE] }],
    [
      'a tenant user with the reader role',
      { id: 'u-2', name: 'Tenant User', isCore: false, tenantId, roles: [REGISTRY_READER_ROLE] },
    ],
  ])('responds 403 to %s, and reads nothing', async (_name, user) => {
    await get(user).expect(403);
    expect(store.registry).not.toHaveBeenCalled();
  });
});
