import { adspId, User } from '@abgov/adsp-service-sdk';
import { createErrorHandler, InvalidOperationError } from '@core-services/core-common';
import { createDocumentedResponseRecorder } from '@core-services/core-common/testing';
import * as express from 'express';
import { Express, RequestHandler } from 'express';
import { join } from 'path';
import * as request from 'supertest';
import { Logger } from 'winston';
import { createkcAdminClient } from '../../keycloak';
import { TenantEntity } from '../models';
import { TenantServiceRoles } from '../roles';
import { TenantCriteria } from '../types';
import { createTenantRouter } from './tenant';
import { createTenantV2Router } from './tenantV2';

jest.mock('../../keycloak', () => ({ createkcAdminClient: jest.fn() }));
const createkcAdminClientMock = createkcAdminClient as jest.MockedFunction<typeof createkcAdminClient>;

// Requests allowed per 5 minutes by the rate limited routes.
const RATE_LIMIT = 200;

// Verifies the roles, request validation, and error responses documented in tenant.swagger.yml by sending requests
// through the v1 and v2 routers as mounted in the service, with the real error handler.
describe('tenant routers documented behaviour', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const documented = createDocumentedResponseRecorder(join(__dirname, 'tenant.swagger.yml'));

  const loggerMock = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as Logger;

  const repositoryMock = { find: jest.fn(), get: jest.fn(), save: jest.fn(), delete: jest.fn() };
  const realmServiceMock = {
    createRealm: jest.fn(),
    disableRealm: jest.fn(),
    enableRealm: jest.fn(),
    deleteRealm: jest.fn(),
    findUserId: jest.fn(),
    deleteUserIdp: jest.fn(),
    checkUserDefaultIdpInCore: jest.fn(),
  };
  const eventServiceMock = { send: jest.fn() };
  const membershipReaderMock = { findMemberships: jest.fn() };
  const workspaceRegistrarMock = { register: jest.fn(), isRegistered: jest.fn() };
  const auditServiceMock = {
    record: jest.fn().mockResolvedValue({ status: 'recorded', eventId: 'event-1' }),
    query: jest.fn(),
    flush: jest.fn(),
    droppedEventCount: 0,
  };

  let tenants: TenantEntity[];

  const user = (id: string, roles: string[], overrides: Partial<User> = {}) =>
    ({
      id,
      name: id,
      email: `${id}@test.co`,
      tenantId,
      isCore: false,
      roles,
      token: { iss: 'https://access.adsp.alberta.ca/auth/realms/test-realm' },
      ...overrides,
    }) as unknown as User;
  const core = (id: string, roles: string[]) => user(id, roles, { isCore: true, tenantId: undefined });
  const serviceAdmin = core('service-admin', [TenantServiceRoles.TenantServiceAdmin]);
  const purgeAdmin = core('purge-admin', [TenantServiceRoles.TenantServiceAdmin, TenantServiceRoles.TenantPurge]);
  const coreUser = core('core-user', []);
  const tenantAdmin = user('tenant-admin', [TenantServiceRoles.TenantAdmin]);
  const plain = user('plain', []);

  function createApp(
    currentUser: User | null,
    routers = { createTenantRouter, createTenantV2Router },
    { creationLimitPerUser }: { creationLimitPerUser?: number } = {},
  ): Express {
    const app = express();
    app.use(documented.middleware);
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = currentUser;
      req.isAuthenticated = (() => !!currentUser) as typeof req.isAuthenticated;
      req.getConfiguration = jest.fn().mockResolvedValue([null, []]);
      next();
    });
    // v1 is mounted behind the jwt strategies only, which reject requests without a valid token.
    const requireToken: RequestHandler = (req, res, next) => (req.user ? next() : res.sendStatus(401));
    app.use(
      '/api/tenant/v1',
      requireToken,
      routers.createTenantRouter({
        tenantRepository: repositoryMock as never,
        realmService: realmServiceMock as never,
        eventService: eventServiceMock,
        auditService: auditServiceMock,
        creationLimitPerUser,
      }),
    );
    app.use(
      '/api/tenant/v2',
      routers.createTenantV2Router({
        logger: loggerMock,
        tenantRepository: repositoryMock as never,
        realmService: realmServiceMock as never,
        eventService: eventServiceMock,
        auditService: auditServiceMock,
        membershipReader: membershipReaderMock,
        creationLimitPerUser,
        workspaceRegistrar: workspaceRegistrarMock,
      }),
    );
    app.use(createErrorHandler(loggerMock));
    return app;
  }

  // The rate limiters are created when the router modules load, so a fresh copy of the modules is used to exhaust
  // them without limiting the other tests.
  function createRateLimitedApp(currentUser: User | null): Express {
    let routers: { createTenantRouter: typeof createTenantRouter; createTenantV2Router: typeof createTenantV2Router };
    jest.isolateModules(() => {
      routers = { ...require('./tenant'), ...require('./tenantV2') };
    });
    return createApp(currentUser, routers);
  }

  async function exhaustRateLimit(app: Express, send: (agent: request.SuperAgentTest) => request.Test) {
    const server = app.listen();
    try {
      const agent = request.agent(server);
      for (let i = 0; i < RATE_LIMIT; i++) {
        await send(agent);
      }
      return await send(agent);
    } finally {
      server.close();
    }
  }

  const matches = (tenant: TenantEntity, criteria: TenantCriteria) =>
    (!criteria.idEquals || tenant.id === criteria.idEquals) &&
    (!criteria.nameEquals || tenant.name === criteria.nameEquals) &&
    (!criteria.realmEquals || tenant.realm === criteria.realmEquals) &&
    (!criteria.statusEquals || tenant.status === criteria.statusEquals) &&
    (!criteria.statusIn || criteria.statusIn.includes(tenant.status || 'active')) &&
    (!criteria.activeOnly || (tenant.status || 'active') === 'active') &&
    (!criteria.adminEmailEquals || tenant.adminEmail === criteria.adminEmailEquals);

  afterEach(async () => {
    await documented.assertDocumented();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    tenants = [
      new TenantEntity(
        repositoryMock as never,
        {
          id: 'test',
          name: 'Test',
          realm: 'test-realm',
          adminEmail: 'admin@test.co',
          status: 'active',
        } as never,
      ),
      new TenantEntity(
        repositoryMock as never,
        {
          id: 'other',
          name: 'Other',
          realm: 'other-realm',
          adminEmail: 'admin@other.co',
          status: 'active',
        } as never,
      ),
    ];
    repositoryMock.find.mockImplementation((criteria) => Promise.resolve(tenants.filter((t) => matches(t, criteria))));
    repositoryMock.get.mockImplementation((id: string) => Promise.resolve(tenants.find((t) => t.id === id) || null));
    repositoryMock.save.mockImplementation((entity: TenantEntity) => {
      entity.id = entity.id || 'new';
      return Promise.resolve(entity);
    });
    repositoryMock.delete.mockResolvedValue(true);
    realmServiceMock.createRealm.mockResolvedValue(undefined);
    realmServiceMock.disableRealm.mockResolvedValue(undefined);
    realmServiceMock.enableRealm.mockResolvedValue(undefined);
    realmServiceMock.deleteRealm.mockResolvedValue(true);
    realmServiceMock.findUserId.mockResolvedValue('user-id');
    realmServiceMock.deleteUserIdp.mockResolvedValue(undefined);
    realmServiceMock.checkUserDefaultIdpInCore.mockResolvedValue(true);
  });

  describe('v1', () => {
    it('responds 401 without a bearer token', async () => {
      const res = await request(createApp(null)).get('/api/tenant/v1/test');
      expect(res.status).toBe(401);
    });

    describe('POST /api/tenant/v1', () => {
      it('allows any core user to create a tenant, which is provisioned asynchronously', async () => {
        const res = await request(createApp(coreUser)).post('/api/tenant/v1').send({ name: 'New Tenant' });
        expect(res.status).toBe(202);
        expect(res.body).toMatchObject({ name: 'New Tenant', status: 'provisioning' });
      });

      it('responds 429 when rate limited', async () => {
        // A tenant user is refused after the rate limiter, so the final 429 can only come from the limiter.
        const res = await exhaustRateLimit(createRateLimitedApp(user('tester', [])), (agent) =>
          agent.post('/api/tenant/v1').send({ name: 'New Tenant' }),
        );
        expect(res.status).toBe(429);
        expect(res.text).toBe('Too many requests, please try again later.');
      });

      it('rejects a tenant user', async () => {
        const res = await request(createApp(user('tester', [])))
          .post('/api/tenant/v1')
          .send({ name: 'New Tenant' });
        expect(res.status).toBe(401);
      });

      it('lets a tenant-service-admin associate an existing realm and responds 200', async () => {
        const res = await request(createApp(serviceAdmin))
          .post('/api/tenant/v1')
          .send({ name: 'New Tenant', realm: 'existing-realm', adminEmail: 'new@test.co' });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ realm: 'existing-realm', status: 'active' });
      });

      it('responds 400 when name is missing', async () => {
        const res = await request(createApp(coreUser)).post('/api/tenant/v1').send({});
        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
      });

      it('responds 400 when the name is already used', async () => {
        const res = await request(createApp(coreUser)).post('/api/tenant/v1').send({ name: 'Other' });
        expect(res.status).toBe(400);
        expect(res.body.errorMessage).toContain('already been used');
      });

      it('responds 429 when a core user has reached the creation limit', async () => {
        const existingAdmin = { ...coreUser, email: 'admin@test.co' } as User;
        const res = await request(createApp(existingAdmin, undefined, { creationLimitPerUser: 1 }))
          .post('/api/tenant/v1')
          .send({ name: 'New Tenant' });
        expect(res.status).toBe(429);
        expect(res.body.errorMessage).toContain('up to 1 tenant');
      });

      it('uses the configured creation limit', async () => {
        const existingAdmin = { ...coreUser, email: 'admin@test.co' } as User;
        const res = await request(createApp(existingAdmin, undefined, { creationLimitPerUser: 2 }))
          .post('/api/tenant/v1')
          .send({ name: 'New Tenant' });
        expect(res.status).toBe(202);
      });
    });

    describe('DELETE /api/tenant/v1', () => {
      it('allows a core tenant-service-admin to archive a tenant by realm', async () => {
        const res = await request(createApp(serviceAdmin)).delete('/api/tenant/v1?realm=other-realm');
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ name: 'Other', status: 'archived' });
        expect(realmServiceMock.disableRealm).toHaveBeenCalled();
        expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
      });

      it('rejects a user without the tenant-service-admin role', async () => {
        const res = await request(createApp(coreUser)).delete('/api/tenant/v1?realm=other-realm');
        expect(res.status).toBe(401);
        expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
      });

      it('responds 400 when realm is missing', async () => {
        const res = await request(createApp(serviceAdmin)).delete('/api/tenant/v1');
        expect(res.status).toBe(400);
      });

      it('responds 404 for an unknown realm', async () => {
        const res = await request(createApp(serviceAdmin)).delete('/api/tenant/v1?realm=unknown');
        expect(res.status).toBe(404);
      });
    });

    describe('GET /api/tenant/v1/:id', () => {
      it('lets a tenant user retrieve their own tenant', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v1/test');
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ success: true, tenant: { name: 'Test' } });
      });

      it('responds 404 to a tenant user for another tenant', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v1/other');
        expect(res.status).toBe(404);
      });

      it('lets a core user retrieve any tenant', async () => {
        const res = await request(createApp(core('core-user', []))).get('/api/tenant/v1/other');
        expect(res.status).toBe(200);
        expect(res.body.tenant.name).toBe('Other');
      });

      it('responds 404 to a tenant user without a tenant ID', async () => {
        const res = await request(createApp(user('no-tenant', [], { tenantId: undefined }))).get('/api/tenant/v1/test');
        expect(res.status).toBe(404);
      });

      it('responds 404 for an unknown tenant', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v1/unknown');
        expect(res.status).toBe(404);
      });
    });

    describe('GET /api/tenant/v1/realm/roles', () => {
      it('returns the realm roles of the tenant of a tenant-admin', async () => {
        const find = jest.fn().mockResolvedValue([{ name: 'tenant-admin' }]);
        createkcAdminClientMock.mockResolvedValue({ roles: { find } } as never);
        const res = await request(createApp(tenantAdmin)).get('/api/tenant/v1/realm/roles');
        expect(res.status).toBe(200);
        expect(find).toHaveBeenCalledWith({ realm: 'test-realm' });
      });

      it('rejects a user without the tenant-admin role', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v1/realm/roles');
        expect(res.status).toBe(401);
      });

      it('responds 401 without a bearer token', async () => {
        const res = await request(createApp(null)).get('/api/tenant/v1/realm/roles');
        expect(res.status).toBe(401);
      });
    });

    describe('GET /api/tenant/v1/realm/:realm', () => {
      it('lets a tenant user retrieve their own tenant by realm', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v1/realm/test-realm');
        expect(res.status).toBe(200);
        expect(res.body.tenant.name).toBe('Test');
      });

      it('responds 404 to a tenant user for the realm of another tenant', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v1/realm/other-realm');
        expect(res.status).toBe(404);
      });

      it('lets a core user retrieve any tenant by realm', async () => {
        const res = await request(createApp(core('core-user', []))).get('/api/tenant/v1/realm/other-realm');
        expect(res.status).toBe(200);
        expect(res.body.tenant.name).toBe('Other');
      });

      it('responds 404 to a tenant user without a tenant ID', async () => {
        const res = await request(createApp(user('no-tenant', [], { tenantId: undefined }))).get(
          '/api/tenant/v1/realm/test-realm',
        );
        expect(res.status).toBe(404);
      });

      it('responds 404 for an unknown realm', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v1/realm/unknown');
        expect(res.status).toBe(404);
      });

      it('responds 401 without a bearer token', async () => {
        const res = await request(createApp(null)).get('/api/tenant/v1/realm/other-realm');
        expect(res.status).toBe(401);
      });
    });

    describe.each([
      ['email', { email: 'admin@test.co' }, { email: 'admin@other.co' }, { email: 'unknown@test.co' }],
      ['name', { name: 'Test' }, { name: 'Other' }, { name: 'Unknown' }],
    ])('POST /api/tenant/v1/%s', (path, found, other, notFound) => {
      it('lets a tenant user find their own tenant', async () => {
        const res = await request(createApp(plain)).post(`/api/tenant/v1/${path}`).send(found);
        expect(res.status).toBe(200);
        expect(res.body.name).toBe('Test');
      });

      it('responds 404 to a tenant user for another tenant', async () => {
        const res = await request(createApp(plain)).post(`/api/tenant/v1/${path}`).send(other);
        expect(res.status).toBe(404);
      });

      it('lets a core user find any tenant', async () => {
        const res = await request(createApp(core('core-user', [])))
          .post(`/api/tenant/v1/${path}`)
          .send(other);
        expect(res.status).toBe(200);
        expect(res.body.name).toBe('Other');
      });

      it(`responds 400 when ${path} is missing`, async () => {
        const res = await request(createApp(plain)).post(`/api/tenant/v1/${path}`).send({});
        expect(res.status).toBe(400);
      });

      it('finds the own tenant of a tenant user when another tenant also matches', async () => {
        tenants.unshift(
          new TenantEntity(
            repositoryMock as never,
            { id: 'dup', name: 'Test', realm: 'dup-realm', adminEmail: 'admin@test.co', status: 'active' } as never,
          ),
        );
        const res = await request(createApp(plain)).post(`/api/tenant/v1/${path}`).send(found);
        expect(res.status).toBe(200);
        expect(res.body.id).toContain('/tenants/test');
      });

      it('responds 404 to a tenant user without a tenant ID', async () => {
        const res = await request(createApp(user('no-tenant', [], { tenantId: undefined })))
          .post(`/api/tenant/v1/${path}`)
          .send(found);
        expect(res.status).toBe(404);
      });
      it.each([{ $ne: null }, { $regex: '.*' }, ['admin@other.co'], ''])(
        `responds 400 when ${path} is not a non-empty string (%j)`,
        async (value) => {
          const res = await request(createApp(plain))
            .post(`/api/tenant/v1/${path}`)
            .send({ [path]: value });
          expect(res.status).toBe(400);
          expect(res.body.adminEmail).toBeUndefined();
        },
      );

      it('responds 404 when there is no matching tenant', async () => {
        const res = await request(createApp(plain)).post(`/api/tenant/v1/${path}`).send(notFound);
        expect(res.status).toBe(404);
      });

      it('responds 401 without a bearer token', async () => {
        const res = await request(createApp(null)).post(`/api/tenant/v1/${path}`).send(found);
        expect(res.status).toBe(401);
      });
    });

    describe('GET /api/tenant/v1/user/id', () => {
      it('looks up the user in the core realm by default for a tenant-admin', async () => {
        const res = await request(createApp(tenantAdmin)).get('/api/tenant/v1/user/id?email=someone@test.co');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ userIdInCore: 'user-id' });
        expect(realmServiceMock.findUserId).toHaveBeenCalledWith('core', 'someone@test.co');
      });

      it('looks up the user in the own realm of a tenant-admin', async () => {
        const res = await request(createApp(tenantAdmin)).get(
          '/api/tenant/v1/user/id?email=someone@test.co&realm=test-realm',
        );
        expect(res.status).toBe(200);
        expect(realmServiceMock.findUserId).toHaveBeenCalledWith('test-realm', 'someone@test.co');
      });

      it('responds 403 to a tenant-admin for the realm of another tenant', async () => {
        const res = await request(createApp(tenantAdmin)).get(
          '/api/tenant/v1/user/id?email=someone@test.co&realm=other-realm',
        );
        expect(res.status).toBe(403);
        expect(realmServiceMock.findUserId).not.toHaveBeenCalled();
      });

      it('lets a core tenant-admin look up a user in any realm', async () => {
        const res = await request(createApp(core('core-admin', [TenantServiceRoles.TenantAdmin]))).get(
          '/api/tenant/v1/user/id?email=someone@test.co&realm=other-realm',
        );
        expect(res.status).toBe(200);
        expect(realmServiceMock.findUserId).toHaveBeenCalledWith('other-realm', 'someone@test.co');
      });

      it('rejects a user without the tenant-admin role', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v1/user/id?email=someone@test.co');
        expect(res.status).toBe(401);
      });

      it('looks up the user in the core realm when realm is empty', async () => {
        const res = await request(createApp(tenantAdmin)).get('/api/tenant/v1/user/id?email=someone@test.co&realm=');
        expect(res.status).toBe(200);
        expect(realmServiceMock.findUserId).toHaveBeenCalledWith('core', 'someone@test.co');
      });

      it('responds 400 when realm is not a string', async () => {
        const res = await request(createApp(tenantAdmin)).get(
          '/api/tenant/v1/user/id?email=someone@test.co&realm=core&realm=other-realm',
        );
        expect(res.status).toBe(400);
      });

      it('responds 400 when email is missing', async () => {
        const res = await request(createApp(tenantAdmin)).get('/api/tenant/v1/user/id');
        expect(res.status).toBe(400);
      });

      it('responds 429 when the rate limit is exceeded', async () => {
        const res = await exhaustRateLimit(createRateLimitedApp(tenantAdmin), (agent) =>
          agent.get('/api/tenant/v1/user/id?email=someone@test.co'),
        );
        expect(res.status).toBe(429);
      });
    });

    describe('GET /api/tenant/v1/user/default-idp', () => {
      it('checks the default identity provider for a tenant-admin', async () => {
        const res = await request(createApp(tenantAdmin)).get('/api/tenant/v1/user/default-idp?userId=user-id');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ hasDefaultIdpInCore: true });
      });

      it('responds 400 when userId is missing', async () => {
        const res = await request(createApp(tenantAdmin)).get('/api/tenant/v1/user/default-idp');
        expect(res.status).toBe(400);
      });

      it('responds 400 when the identity providers of the user cannot be read', async () => {
        realmServiceMock.checkUserDefaultIdpInCore.mockRejectedValueOnce(new InvalidOperationError('Failed'));
        const res = await request(createApp(tenantAdmin)).get('/api/tenant/v1/user/default-idp?userId=unknown');
        expect(res.status).toBe(400);
      });

      it('rejects a user without the tenant-admin role', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v1/user/default-idp?userId=user-id');
        expect(res.status).toBe(401);
      });

      it('responds 429 when the rate limit is exceeded', async () => {
        const res = await exhaustRateLimit(createRateLimitedApp(tenantAdmin), (agent) =>
          agent.get('/api/tenant/v1/user/default-idp?userId=user-id'),
        );
        expect(res.status).toBe(429);
      });
    });

    describe('DELETE /api/tenant/v1/user/idp', () => {
      it('removes the identity provider link for a tenant-admin', async () => {
        const res = await request(createApp(tenantAdmin)).delete(
          '/api/tenant/v1/user/idp?userId=user-id&realm=test-realm&idpName=core',
        );
        expect(res.status).toBe(200);
        expect(realmServiceMock.deleteUserIdp).toHaveBeenCalledWith('user-id', 'test-realm', 'core');
      });

      it('removes the identity provider link of a core user, as the webapp does', async () => {
        const res = await request(createApp(tenantAdmin)).delete('/api/tenant/v1/user/idp?userId=user-id&realm=core');
        expect(res.status).toBe(200);
        expect(realmServiceMock.deleteUserIdp).toHaveBeenCalledWith('user-id', 'core', undefined);
      });

      it('responds 403 to a tenant-admin for the realm of another tenant', async () => {
        const res = await request(createApp(tenantAdmin)).delete(
          '/api/tenant/v1/user/idp?userId=user-id&realm=other-realm',
        );
        expect(res.status).toBe(403);
        expect(realmServiceMock.deleteUserIdp).not.toHaveBeenCalled();
      });

      it('responds 400 when realm is missing', async () => {
        const res = await request(createApp(tenantAdmin)).delete('/api/tenant/v1/user/idp?userId=user-id');
        expect(res.status).toBe(400);
      });

      it('responds 400 when the identity provider link cannot be removed', async () => {
        realmServiceMock.deleteUserIdp.mockRejectedValueOnce(new InvalidOperationError('Failed'));
        const res = await request(createApp(tenantAdmin)).delete(
          '/api/tenant/v1/user/idp?userId=user-id&realm=test-realm',
        );
        expect(res.status).toBe(400);
      });

      it('rejects a user without the tenant-admin role', async () => {
        const res = await request(createApp(plain)).delete('/api/tenant/v1/user/idp?userId=user-id&realm=test-realm');
        expect(res.status).toBe(401);
      });

      it('responds 429 when the rate limit is exceeded', async () => {
        const res = await exhaustRateLimit(createRateLimitedApp(tenantAdmin), (agent) =>
          agent.delete('/api/tenant/v1/user/idp?userId=user-id&realm=test-realm'),
        );
        expect(res.status).toBe(429);
      });
    });
  });

  describe('v2', () => {
    describe('GET /api/tenant/v2/memberships', () => {
      it('returns the tenants a core user is a member of', async () => {
        membershipReaderMock.findMemberships.mockResolvedValueOnce({
          'other-realm': { userId: 'other-user', roles: ['urn:ads:platform:tenant-service:tenant-admin'] },
        });
        const res = await request(createApp(core('member', []))).get('/api/tenant/v2/memberships');
        expect(res.status).toBe(200);
        expect(res.body.results).toEqual([
          {
            id: 'urn:ads:platform:tenant-service:v2:/tenants/other',
            name: 'Other',
            realm: 'other-realm',
            userId: 'other-user',
            roles: ['urn:ads:platform:tenant-service:tenant-admin'],
          },
        ]);
      });

      it('responds 403 to a tenant user', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v2/memberships');
        expect(res.status).toBe(403);
        expect(membershipReaderMock.findMemberships).not.toHaveBeenCalled();
      });

      it('responds 401 without a bearer token', async () => {
        const res = await request(createApp(null)).get('/api/tenant/v2/memberships');
        expect(res.status).toBe(401);
      });
    });
    describe('GET /api/tenant/v2/creation-limit', () => {
      it("returns a core user's limit, how many tenants they administer and how many are left", async () => {
        const existingAdmin = { ...coreUser, email: 'admin@test.co' } as User;
        const res = await request(createApp(existingAdmin, undefined, { creationLimitPerUser: 2 })).get(
          '/api/tenant/v2/creation-limit',
        );
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ limit: 2, used: 1, remaining: 1 });
      });

      it('returns no limit for a tenant-service-admin', async () => {
        const res = await request(createApp({ ...serviceAdmin, email: 'admin@test.co' } as User)).get(
          '/api/tenant/v2/creation-limit',
        );
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ limit: null, used: 1, remaining: null });
      });

      it('responds 400 for a caller without an email', async () => {
        const res = await request(createApp({ ...coreUser, email: undefined } as User)).get(
          '/api/tenant/v2/creation-limit',
        );
        expect(res.status).toBe(400);
      });

      it.each([
        ['a tenant user', user('tester', [])],
        ['a request without a bearer token', null],
      ])('responds 401 to %s', async (_case, caller) => {
        const res = await request(createApp(caller)).get('/api/tenant/v2/creation-limit');
        expect(res.status).toBe(401);
        expect(repositoryMock.find).not.toHaveBeenCalled();
      });

      it('responds 429 when rate limited', async () => {
        const res = await exhaustRateLimit(createRateLimitedApp(coreUser), (agent) =>
          agent.get('/api/tenant/v2/creation-limit'),
        );
        expect(res.status).toBe(429);
      });
    });

    describe('POST /api/tenant/v2/workspace-registrations', () => {
      const urn = (id: string) => `urn:ads:platform:tenant-service:v2:/tenants/${id}`;

      it('registers the workspace client in tenants without it and skips the tenants that have it', async () => {
        workspaceRegistrarMock.isRegistered.mockImplementation(({ realm }) => Promise.resolve(realm === 'test-realm'));
        workspaceRegistrarMock.register.mockResolvedValue(undefined);

        const res = await request(createApp(serviceAdmin)).post('/api/tenant/v2/workspace-registrations');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          registered: [{ id: urn('other'), name: 'Other' }],
          alreadyRegistered: 1,
          failed: [],
        });
        expect(workspaceRegistrarMock.register).toHaveBeenCalledTimes(1);
        expect(workspaceRegistrarMock.register).toHaveBeenCalledWith(expect.objectContaining({ realm: 'other-realm' }));
      });

      it('carries on past a tenant that fails and reports it', async () => {
        workspaceRegistrarMock.isRegistered.mockResolvedValue(false);
        workspaceRegistrarMock.register.mockImplementation(({ realm }) =>
          realm === 'test-realm' ? Promise.reject(new Error('Request failed with status code 503')) : Promise.resolve(),
        );

        const res = await request(createApp(serviceAdmin)).post('/api/tenant/v2/workspace-registrations');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          registered: [{ id: urn('other'), name: 'Other' }],
          alreadyRegistered: 0,
          failed: [{ id: urn('test'), name: 'Test', error: 'Request failed with status code 503' }],
        });
      });

      it('rejects a user without the tenant-service-admin role', async () => {
        const res = await request(createApp(coreUser)).post('/api/tenant/v2/workspace-registrations');
        expect(res.status).toBe(401);
        expect(workspaceRegistrarMock.register).not.toHaveBeenCalled();
      });

      it('responds 401 without a bearer token', async () => {
        const res = await request(createApp(null)).post('/api/tenant/v2/workspace-registrations');
        expect(res.status).toBe(401);
      });
    });
    describe('GET /api/tenant/v2/tenants', () => {
      it('allows an anonymous request with name criteria, without the administrator email', async () => {
        const res = await request(createApp(null)).get('/api/tenant/v2/tenants?name=Other');
        expect(res.status).toBe(200);
        expect(res.body.results).toEqual([expect.objectContaining({ name: 'Other' })]);
        expect(res.body.results[0].adminEmail).toBeUndefined();
      });

      it('allows an anonymous request with realm criteria', async () => {
        const res = await request(createApp(null)).get('/api/tenant/v2/tenants?realm=other-realm');
        expect(res.status).toBe(200);
        expect(res.body.results).toHaveLength(1);
      });

      it('responds 401 for an anonymous request without name or realm criteria', async () => {
        const res = await request(createApp(null)).get('/api/tenant/v2/tenants?adminEmail=admin@other.co');
        expect(res.status).toBe(401);
      });

      it('limits a tenant user to their own tenant', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v2/tenants');
        expect(res.status).toBe(200);
        expect(res.body.results).toEqual([expect.objectContaining({ name: 'Test', adminEmail: 'admin@test.co' })]);
      });

      it('lets a core user find any tenant', async () => {
        const res = await request(createApp(core('core', []))).get('/api/tenant/v2/tenants');
        expect(res.body.results).toHaveLength(2);
      });

      it('only includes active tenants', async () => {
        await request(createApp(null)).get('/api/tenant/v2/tenants?name=Other');
        expect(repositoryMock.find).toHaveBeenCalledWith(expect.objectContaining({ activeOnly: true }));
      });

      it('lets a core tenant-service-admin find tenants of every status without a status filter', async () => {
        tenants[1].archive();
        const res = await request(createApp(serviceAdmin)).get('/api/tenant/v2/tenants');
        expect(res.status).toBe(200);
        expect(res.body.results).toEqual([
          expect.objectContaining({ name: 'Test', status: 'active' }),
          expect.objectContaining({ name: 'Other', status: 'archived' }),
        ]);
      });

      it('lets a core tenant-service-admin find archived tenants', async () => {
        tenants[1].archive();
        const res = await request(createApp(serviceAdmin)).get('/api/tenant/v2/tenants?status=archived');
        expect(res.status).toBe(200);
        expect(res.body.results).toEqual([expect.objectContaining({ name: 'Other', status: 'archived' })]);
      });

      it('responds 401 for archived tenants without the tenant-service-admin role', async () => {
        const res = await request(createApp(core('core', []))).get('/api/tenant/v2/tenants?status=archived');
        expect(res.status).toBe(401);
      });

      it('excludes archived tenants for a core user without the tenant-service-admin role', async () => {
        tenants[1].archive();
        const res = await request(createApp(core('core', []))).get('/api/tenant/v2/tenants');
        expect(res.body.results).toEqual([expect.objectContaining({ name: 'Test' })]);
      });

      it('lets a core tenant-service-admin find provisioning tenants', async () => {
        tenants[1].status = 'provisioning';
        const res = await request(createApp(serviceAdmin)).get('/api/tenant/v2/tenants?status=provisioning');
        expect(res.status).toBe(200);
        expect(res.body.results).toEqual([expect.objectContaining({ name: 'Other', status: 'provisioning' })]);
      });

      it('lets a core tenant-service-admin find tenants of several statuses', async () => {
        tenants[1].status = 'provisioning';
        const res = await request(createApp(serviceAdmin)).get('/api/tenant/v2/tenants?status=active,provisioning');
        expect(res.status).toBe(200);
        expect(res.body.results).toHaveLength(2);
      });

      it('treats a status list with spaces and duplicates as one status', async () => {
        await request(createApp(serviceAdmin)).get('/api/tenant/v2/tenants?status=%20active%20,%20active');
        expect(repositoryMock.find).toHaveBeenCalledWith(expect.objectContaining({ statusIn: ['active'] }));
      });

      it.each([
        ['a tenant user', plain],
        ['an anonymous caller', null],
      ])('responds 401 for a status filter from %s', async (_, currentUser) => {
        const res = await request(createApp(currentUser)).get('/api/tenant/v2/tenants?name=Other&status=active');
        expect(res.status).toBe(401);
        expect(repositoryMock.find).not.toHaveBeenCalled();
      });

      it.each(['status=pending', 'status=active,', 'status=', 'status=active&status=archived'])(
        'responds 400 for %s',
        async (query) => {
          const res = await request(createApp(serviceAdmin)).get(`/api/tenant/v2/tenants?${query}`);
          expect(res.status).toBe(400);
          expect(repositoryMock.find).not.toHaveBeenCalled();
        },
      );

      it.each([`name=${'a'.repeat(51)}`, `realm=${'a'.repeat(51)}`, 'adminEmail=not-an-email'])(
        'responds 400 for %s',
        async (query) => {
          const res = await request(createApp(plain)).get(`/api/tenant/v2/tenants?${query}`);
          expect(res.status).toBe(400);
        },
      );
    });

    describe('POST /api/tenant/v2/tenants', () => {
      it('creates a tenant with a new realm for any core user and responds 202', async () => {
        const res = await request(createApp(coreUser)).post('/api/tenant/v2/tenants').send({ name: 'New Tenant' });
        expect(res.status).toBe(202);
        expect(res.body).toMatchObject({ name: 'New Tenant', status: 'provisioning', adminEmail: coreUser.email });
      });

      it('lets a tenant-service-admin associate an existing realm and responds 200', async () => {
        const res = await request(createApp(serviceAdmin))
          .post('/api/tenant/v2/tenants')
          .send({ name: 'New Tenant', realm: 'existing-realm', adminEmail: 'new@test.co' });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ realm: 'existing-realm', adminEmail: 'new@test.co', status: 'active' });
        expect(realmServiceMock.createRealm).not.toHaveBeenCalled();
      });

      it('responds 400 when a tenant-service-admin sets realm without adminEmail', async () => {
        const res = await request(createApp(serviceAdmin))
          .post('/api/tenant/v2/tenants')
          .send({ name: 'New Tenant', realm: 'existing-realm' });
        expect(res.status).toBe(400);
      });

      it.each([
        ['realm', { realm: 'existing-realm' }],
        ['adminEmail', { adminEmail: 'new@test.co' }],
      ])('rejects a core user setting %s', async (_field, body) => {
        const res = await request(createApp(coreUser))
          .post('/api/tenant/v2/tenants')
          .send({ name: 'New Tenant', ...body });
        expect(res.status).toBe(401);
      });

      it('responds 400 when the name is already used', async () => {
        const res = await request(createApp(coreUser)).post('/api/tenant/v2/tenants').send({ name: 'Other' });
        expect(res.status).toBe(400);
      });

      it('responds 429, naming the limit, when a core user has reached the creation limit', async () => {
        const existingAdmin = { ...coreUser, email: 'admin@test.co' } as User;
        const res = await request(createApp(existingAdmin, undefined, { creationLimitPerUser: 1 }))
          .post('/api/tenant/v2/tenants')
          .send({ name: 'New Tenant' });
        expect(res.status).toBe(429);
        expect(res.body.errorMessage).toContain('You can create up to 1 tenant and you already administer 1.');
        expect(repositoryMock.save).not.toHaveBeenCalled();
      });

      it('uses the configured creation limit', async () => {
        const existingAdmin = { ...coreUser, email: 'admin@test.co' } as User;
        const res = await request(createApp(existingAdmin, undefined, { creationLimitPerUser: 2 }))
          .post('/api/tenant/v2/tenants')
          .send({ name: 'New Tenant' });
        expect(res.status).toBe(202);
      });

      it('lets a tenant-service-admin create past the creation limit', async () => {
        const res = await request(
          createApp({ ...serviceAdmin, email: 'admin@test.co' } as User, undefined, {
            creationLimitPerUser: 0,
          }),
        )
          .post('/api/tenant/v2/tenants')
          .send({ name: 'New Tenant' });
        expect(res.status).toBe(202);
      });

      it.each([
        ['name is missing', {}],
        ['name has invalid characters', { name: 'New-Tenant!' }],
        ['name is longer than 50 characters', { name: 'a'.repeat(51) }],
      ])('responds 400 when %s', async (_case, body) => {
        const res = await request(createApp(coreUser)).post('/api/tenant/v2/tenants').send(body);
        expect(res.status).toBe(400);
      });

      it('responds 429 when rate limited', async () => {
        // A tenant user is refused after the rate limiter, so the final 429 can only come from the limiter.
        const res = await exhaustRateLimit(createRateLimitedApp(user('tester', [])), (agent) =>
          agent.post('/api/tenant/v2/tenants').send({ name: 'New Tenant' }),
        );
        expect(res.status).toBe(429);
        expect(res.text).toBe('Too many requests, please try again later.');
      });

      it('rejects a tenant user', async () => {
        const res = await request(createApp(user('tester', [])))
          .post('/api/tenant/v2/tenants')
          .send({ name: 'New Tenant' });
        expect(res.status).toBe(401);
      });

      it('responds 401 without a bearer token', async () => {
        const res = await request(createApp(null)).post('/api/tenant/v2/tenants').send({ name: 'New Tenant' });
        expect(res.status).toBe(401);
      });
    });

    describe('GET /api/tenant/v2/tenants/:id', () => {
      it('lets a tenant user retrieve their own tenant', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v2/tenants/test');
        expect(res.status).toBe(200);
        expect(res.body.name).toBe('Test');
      });

      it('responds 404 when a tenant user retrieves another tenant', async () => {
        const res = await request(createApp(plain)).get('/api/tenant/v2/tenants/other');
        expect(res.status).toBe(404);
      });

      it('lets a core user retrieve any tenant', async () => {
        const res = await request(createApp(core('core', []))).get('/api/tenant/v2/tenants/other');
        expect(res.status).toBe(200);
      });

      it('responds 404 for an unknown tenant', async () => {
        const res = await request(createApp(core('core', []))).get('/api/tenant/v2/tenants/unknown');
        expect(res.status).toBe(404);
      });

      it('responds 401 without a bearer token', async () => {
        const res = await request(createApp(null)).get('/api/tenant/v2/tenants/test');
        expect(res.status).toBe(401);
      });
    });

    describe('PATCH /api/tenant/v2/tenants/:id/name', () => {
      it('allows a core tenant-service-admin', async () => {
        const res = await request(createApp(serviceAdmin))
          .patch('/api/tenant/v2/tenants/other/name')
          .send({ name: 'Renamed' });
        expect(res.status).toBe(200);
        expect(res.body.name).toBe('Renamed');
      });

      it('rejects a tenant-admin renaming their own tenant', async () => {
        const res = await request(createApp(tenantAdmin))
          .patch('/api/tenant/v2/tenants/test/name')
          .send({ name: 'Renamed' });
        expect(res.status).toBe(401);
      });

      it('responds 400 for a name with invalid characters', async () => {
        const res = await request(createApp(serviceAdmin))
          .patch('/api/tenant/v2/tenants/other/name')
          .send({ name: 'Re:named' });
        expect(res.status).toBe(400);
      });

      it('responds 400 for a name another tenant already uses', async () => {
        const res = await request(createApp(serviceAdmin))
          .patch('/api/tenant/v2/tenants/other/name')
          .send({ name: 'Test' });
        expect(res.status).toBe(400);
        expect(repositoryMock.save).not.toHaveBeenCalled();
      });

      it('allows renaming a tenant to its own current name', async () => {
        const res = await request(createApp(serviceAdmin))
          .patch('/api/tenant/v2/tenants/other/name')
          .send({ name: 'Other' });
        expect(res.status).toBe(200);
        expect(res.body.name).toBe('Other');
      });

      it('responds 404 for an unknown tenant', async () => {
        const res = await request(createApp(serviceAdmin))
          .patch('/api/tenant/v2/tenants/unknown/name')
          .send({ name: 'Renamed' });
        expect(res.status).toBe(404);
      });

      it('responds 401 without a bearer token', async () => {
        const res = await request(createApp(null)).patch('/api/tenant/v2/tenants/other/name').send({ name: 'Renamed' });
        expect(res.status).toBe(401);
      });

      it('responds 429 when the rate limit is exceeded', async () => {
        const res = await exhaustRateLimit(createRateLimitedApp(serviceAdmin), (agent) =>
          agent.patch('/api/tenant/v2/tenants/other/name').send({ name: 'Renamed' }),
        );
        expect(res.status).toBe(429);
      });
    });

    describe('DELETE /api/tenant/v2/tenants/:id', () => {
      it('allows a core tenant-service-admin to archive a tenant', async () => {
        const res = await request(createApp(serviceAdmin)).delete('/api/tenant/v2/tenants/other');
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ name: 'Other', status: 'archived', deletedAt: expect.any(String) });
        expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
      });

      it('responds 403 for purge without the tenant-purge role', async () => {
        const res = await request(createApp(serviceAdmin)).delete('/api/tenant/v2/tenants/other?purge=true');
        expect(res.status).toBe(403);
        expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
      });

      it('responds 400 for purge of a tenant that is not archived', async () => {
        const res = await request(createApp(purgeAdmin)).delete('/api/tenant/v2/tenants/other?purge=true');
        expect(res.status).toBe(400);
        expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
      });

      it('allows a tenant-purge user to purge an archived tenant', async () => {
        tenants[1].archive();
        const res = await request(createApp(purgeAdmin)).delete('/api/tenant/v2/tenants/other?purge=true');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ deletedRealm: true, deletedTenant: true, success: true });
      });

      it('responds 400 for an invalid purge value', async () => {
        const res = await request(createApp(purgeAdmin)).delete('/api/tenant/v2/tenants/other?purge=maybe');
        expect(res.status).toBe(400);
      });

      it('rejects a user without the tenant-service-admin role', async () => {
        const res = await request(createApp(tenantAdmin)).delete('/api/tenant/v2/tenants/test');
        expect(res.status).toBe(401);
        expect(realmServiceMock.deleteRealm).not.toHaveBeenCalled();
      });

      it('responds 404 for an unknown tenant', async () => {
        const res = await request(createApp(serviceAdmin)).delete('/api/tenant/v2/tenants/unknown');
        expect(res.status).toBe(404);
      });

      it('responds 401 without a bearer token', async () => {
        const res = await request(createApp(null)).delete('/api/tenant/v2/tenants/other');
        expect(res.status).toBe(401);
      });
    });

    describe('POST /api/tenant/v2/tenants/:id/restore', () => {
      it('allows a core tenant-service-admin to restore an archived tenant', async () => {
        tenants[1].archive();
        const res = await request(createApp(serviceAdmin)).post('/api/tenant/v2/tenants/other/restore');
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ name: 'Other', status: 'active' });
        expect(res.body.deletedAt).toBeUndefined();
        expect(realmServiceMock.enableRealm).toHaveBeenCalled();
      });

      it('responds 400 for a tenant that is not archived', async () => {
        const res = await request(createApp(serviceAdmin)).post('/api/tenant/v2/tenants/other/restore');
        expect(res.status).toBe(400);
      });

      it('rejects a user without the tenant-service-admin role', async () => {
        const res = await request(createApp(tenantAdmin)).post('/api/tenant/v2/tenants/test/restore');
        expect(res.status).toBe(401);
      });

      it('responds 404 for an unknown tenant', async () => {
        const res = await request(createApp(serviceAdmin)).post('/api/tenant/v2/tenants/unknown/restore');
        expect(res.status).toBe(404);
      });

      it('responds 401 without a bearer token', async () => {
        const res = await request(createApp(null)).post('/api/tenant/v2/tenants/other/restore');
        expect(res.status).toBe(401);
      });
    });
  });
});
