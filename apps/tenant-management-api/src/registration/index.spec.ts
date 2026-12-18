import { adspId } from '@abgov/adsp-service-sdk';
import { ConfigurationClient, createErrorHandler } from '@core-services/core-common';
import { TENANT_ADMIN_ROLE } from '@core-services/permission-catalogue';
import * as express from 'express';
import * as passport from 'passport';
import { Strategy } from 'passport-strategy';
import * as request from 'supertest';
import { applyRegistrationMiddleware, createTenantExists } from './index';
import { REGISTRATION_API_PATH } from './router';

class StubStrategy extends Strategy {
  constructor(
    public name: string,
    private user?: Express.User,
  ) {
    super();
  }

  authenticate() {
    if (this.user) {
      this.success(this.user);
    } else {
      this.fail(401);
    }
  }
}

// Mounts the API as main.ts does, with a strategy that sets only user.tenantId, as the SDK's jwt-tenant does.
describe('applyRegistrationMiddleware', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/acme`;
  const user = {
    id: 'u-1',
    name: 'Jane Admin',
    isCore: false,
    tenantId,
    roles: [TENANT_ADMIN_ROLE],
    token: { bearer: 't' },
  };
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const keycloak = {
    listClients: jest.fn().mockResolvedValue([]),
    listClientRoles: jest.fn(),
    createClient: jest.fn(),
    createClientRole: jest.fn(),
  };

  afterEach(() => jest.restoreAllMocks());

  it('resolves the tenant of the token before the router runs', async () => {
    jest.spyOn(ConfigurationClient.prototype, 'getTenantConfiguration').mockResolvedValue({});
    jest.spyOn(ConfigurationClient.prototype, 'getCoreDocument').mockResolvedValue({});
    passport.use(new StubStrategy('jwt'));
    passport.use(new StubStrategy('jwt-tenant', user as Express.User));
    const tenantHandler = jest.fn((req, _res, next) => {
      req.tenant = { id: req.user.tenantId, name: 'acme', realm: 'acme' };
      next();
    });

    const app = express();
    app.use(passport.initialize());
    applyRegistrationMiddleware(app, {
      logger: logger as never,
      directory: { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() },
      tokenProvider: { getAccessToken: jest.fn() },
      auditService: { record: jest.fn() } as never,
      tenantHandler,
      createKeycloak: () => keycloak,
      tenantRepository: { find: jest.fn().mockResolvedValue([]) },
    });
    app.use(createErrorHandler(logger as never));

    const res = await request(app).get(`${REGISTRATION_API_PATH}/registrations`);

    expect(res.status).toBe(200);
    expect(tenantHandler).toHaveBeenCalled();
  });
});

describe('applyRegistrationMiddleware with a core service account', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const proxyAccount = {
    id: 'p-1',
    name: 'service-account-adsp-proxy',
    isCore: true,
    roles: ['urn:ads:platform:tenant-service:application-registry-reader'],
    token: { bearer: 't' },
  };

  afterEach(() => jest.restoreAllMocks());

  function createApp() {
    jest.spyOn(ConfigurationClient.prototype, 'getCoreDocument').mockResolvedValue({});
    passport.use(new StubStrategy('jwt', proxyAccount as Express.User));
    passport.use(new StubStrategy('jwt-tenant'));
    const app = express();
    app.use(passport.initialize());
    applyRegistrationMiddleware(app, {
      logger: logger as never,
      directory: { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() },
      tokenProvider: { getAccessToken: jest.fn() },
      auditService: { record: jest.fn() } as never,
      tenantHandler: (_req, _res, next) => next(),
      createKeycloak: () => ({
        listClients: jest.fn(),
        listClientRoles: jest.fn(),
        createClient: jest.fn(),
        createClientRole: jest.fn(),
      }),
      tenantRepository: { find: jest.fn().mockResolvedValue([]) },
    });
    app.use(createErrorHandler(logger as never));
    return app;
  }

  it('reads the registry', async () => {
    const res = await request(createApp()).get(`${REGISTRATION_API_PATH}/registry`).expect(200);
    expect(res.body).toEqual({ revision: null, registrations: [] });
  });

  it('cannot use the admin routes with the reader role', async () => {
    await request(createApp()).get(`${REGISTRATION_API_PATH}/registrations`).expect(403);
  });
});

describe('createTenantExists', () => {
  const find = jest.fn();
  const tenantExists = createTenantExists({ find });

  beforeEach(() => find.mockReset());

  it('finds the tenant by the last segment of its tenant URN', async () => {
    find.mockResolvedValue([{ id: '6b1b67a88f1e7061f99df8a3' }]);
    await expect(tenantExists('urn:ads:platform:tenant-service:v2:/tenants/6b1b67a88f1e7061f99df8a3')).resolves.toBe(
      true,
    );
    expect(find).toHaveBeenCalledWith({ idEquals: '6b1b67a88f1e7061f99df8a3' });
  });

  it('gives false when no tenant has the ID', async () => {
    find.mockResolvedValue([]);
    await expect(tenantExists('urn:ads:platform:tenant-service:v2:/tenants/ghost')).resolves.toBe(false);
  });

  it.each([
    'urn:ads:platform:tenant-service:v2:/tenants/',
    'urn:ads:platform:tenant-service:v2:/tenants/6b1b67a88f1e7061f99df8a3/',
  ])('gives false for %s, which has no tenant ID, and never lists all tenants', async (tenantId) => {
    find.mockResolvedValue([{ id: '6b1b67a88f1e7061f99df8a3' }]);
    await expect(tenantExists(tenantId)).resolves.toBe(false);
  });

  it.each([
    'urn:ads:platform:tenant-service:v1:/tenants/6b1b67a88f1e7061f99df8a3',
    'urn:ads:acme:tenant-service:v2:/tenants/6b1b67a88f1e7061f99df8a3',
    'urn:ads:platform:tenant-service:v2:/tenants/6B1B67A88F1E7061F99DF8A3',
    'urn:ads:platform:tenant-service:v2:/other/6b1b67a88f1e7061f99df8a3',
  ])('gives false for %s, which is not the canonical ID of the tenant it finds', async (tenantId) => {
    find.mockResolvedValue([{ id: '6b1b67a88f1e7061f99df8a3' }]);
    await expect(tenantExists(tenantId)).resolves.toBe(false);
  });

  it.each(['not-a-tenant-id', 'urn:ads:platform:file-service:v1:/tenants/acme', 'urn:ads:platform:tenant-service'])(
    'gives false for %s, which is not a tenant URN, without a lookup',
    async (tenantId) => {
      await expect(tenantExists(tenantId)).resolves.toBe(false);
      expect(find).not.toHaveBeenCalled();
    },
  );
});
