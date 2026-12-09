import type { RequestHandler } from 'express';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { adspGet, getServiceToken } from './adsp/client';
import { loadDirectory } from './adsp/directory';
import { createApp } from './app';
import { refreshTokens } from './auth/oidc';
import type { PlatformRole } from './session/router';

jest.mock('./adsp/client', () => ({
  ...jest.requireActual('./adsp/client'),
  getServiceToken: jest.fn().mockResolvedValue('service-token'),
  adspGet: jest.fn(),
}));

jest.mock('./auth/oidc', () => ({
  ...jest.requireActual('./auth/oidc'),
  refreshTokens: jest.fn().mockRejectedValue(new Error('HTTP 400: invalid_grant')),
  revokeRefreshToken: jest.fn().mockResolvedValue(undefined),
}));

const signedInAs =
  (platformRole?: PlatformRole): RequestHandler =>
  (req, _res, next) => {
    const user = platformRole && { sub: 'user-1', email: 'pat@gov.ab.ca', roles: [], platformRole };
    req.session = { user, accessToken: user && 'user-token' } as unknown as typeof req.session;
    next();
  };

beforeAll(async () => {
  jest.mocked(adspGet).mockResolvedValueOnce([
    {
      service: 'tenant-service:v2',
      url: 'https://tenant.example/api/tenant/v2',
      urn: 'urn:ads:platform:tenant-service:v2',
    },
    { service: 'tenant-service', url: 'https://tenant.example', urn: 'urn:ads:platform:tenant-service' },
    { service: 'tenant-app', url: 'https://tmw.example', urn: 'urn:ads:platform:tenant-app' },
    { service: 'access-service', url: 'https://access.example', urn: 'urn:ads:platform:access-service' },
  ]);
  await loadDirectory('https://directory.example');
});

const signedInRoutes = [
  '/api/tenants',
  '/api/discovery',
  '/api/announcements',
  '/api/links',
  '/api/catalogue',
  '/api/subscriptions',
];

const platformRoutes = [
  '/api/metrics/platform',
  '/api/audit',
  '/api/feedback',
  '/api/notifications/history',
  '/api/forms',
  '/api/events',
  '/api/services/adoption',
  '/api/admin/platform-users',
  '/api/reports/tenants',
];

describe('workspace API access', () => {
  it.each([...signedInRoutes, ...platformRoutes, '/api/a-route-added-later'])(
    'rejects %s without a signed-in user',
    async (path) => {
      const res = await request(createApp(signedInAs())).get(path);

      expect(res.status).toBe(401);
    },
  );

  it.each(platformRoutes)('rejects %s for a user without a platform role', async (path) => {
    const res = await request(createApp(signedInAs('none'))).get(path);

    expect(res.status).toBe(403);
  });

  it.each([
    ['post', '/api/announcements'],
    ['put', '/api/announcements/ann-1'],
    ['delete', '/api/announcements/ann-1'],
    ['post', '/api/notifications/send'],
  ] as const)('rejects %s %s for a user without a platform role', async (method, path) => {
    const res = await request(createApp(signedInAs('none')))
      [method](path)
      .send({ title: 't', body: 'b' });

    expect(res.status).toBe(403);
  });

  it('lets platform users post an announcement without a passphrase', async () => {
    const res = await request(createApp(signedInAs('operator')))
      .post('/api/announcements')
      .send({ title: 'Maintenance', body: 'Tonight' });

    expect(res.status).toBe(201);
  });

  it('keeps the health check public', async () => {
    const res = await request(createApp(signedInAs())).get('/health');

    expect(res.status).toBe(200);
  });
});

describe('GET /api/tenants', () => {
  const tenantAdmin = ['urn:ads:platform:tenant-service:tenant-admin'];
  const membershipsUrl = 'https://tenant.example/api/tenant/v2/memberships';

  function tenantServiceReturns(memberships: unknown) {
    jest.mocked(adspGet).mockImplementation((url) =>
      url === membershipsUrl
        ? memberships instanceof Error
          ? Promise.reject(memberships)
          : Promise.resolve(memberships)
        : Promise.resolve({
            results: [
              { id: 'urn:t1', name: 'Tenant 1', realm: 'r1', adminEmail: 'admin@gov.ab.ca', status: 'active' },
              { id: 'urn:t2', name: 'Tenant 2', realm: 'r2', adminEmail: 'admin@gov.ab.ca', status: 'active' },
            ],
          }),
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    tenantServiceReturns({ results: [{ id: 'urn:t1', name: 'Tenant 1', realm: 'r1', roles: tenantAdmin }] });
  });

  it("gives users without a platform role only their tenants, read with the user's own token", async () => {
    const res = await request(createApp(signedInAs('none'))).get('/api/tenants');

    expect(res.body).toMatchObject({
      tenants: [{ id: 'urn:t1', name: 'Tenant 1', realm: 'r1', status: 'active', roles: tenantAdmin }],
      total: 1,
      membershipsAvailable: true,
    });
    expect(adspGet).toHaveBeenCalledWith(membershipsUrl, 'user-token');
    expect(adspGet).toHaveBeenCalledTimes(1);
  });

  it('gives platform users every tenant, read with their own token, with their roles where they are a member', async () => {
    const res = await request(createApp(signedInAs('operator'))).get('/api/tenants');

    expect(
      res.body.tenants.map(({ realm, roles }: { realm: string; roles: string[] | null }) => [realm, roles]),
    ).toEqual([
      ['r1', tenantAdmin],
      ['r2', null],
    ]);
    expect(adspGet).toHaveBeenCalledWith('https://tenant.example/api/tenant/v2/tenants', 'user-token');
    expect(getServiceToken).not.toHaveBeenCalled();
  });

  it('says when memberships are unavailable instead of failing', async () => {
    tenantServiceReturns(new Error('HTTP 401'));

    const user = await request(createApp(signedInAs('none'))).get('/api/tenants');
    const operator = await request(createApp(signedInAs('operator'))).get('/api/tenants');

    expect(user.body).toMatchObject({ tenants: [], membershipsAvailable: false });
    expect(operator.body).toMatchObject({ total: 2, membershipsAvailable: false });
  });

  it('never returns tenant admin emails', async () => {
    const res = await request(createApp(signedInAs('admin'))).get('/api/tenants');

    expect(res.body.tenants).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toContain('admin@gov.ab.ca');
  });

  it('links each tenant to its tenant admin page from the directory', async () => {
    const res = await request(createApp(signedInAs('admin'))).get('/api/tenants');

    expect(res.body.tenants[0].openUrl).toBe('https://tmw.example/admin?realm=r1');
  });
});

describe('GET /api/links', () => {
  const groupIds = (body: { groups: Array<{ id: string }> }) => body.groups.map((group) => group.id);

  it('builds app and service links from the directory', async () => {
    const res = await request(createApp(signedInAs('none'))).get('/api/links');

    expect(res.body.tenantAdminUrl).toBe('https://tmw.example');
    const apps = res.body.groups.find((group: { id: string }) => group.id === 'apps');
    expect(apps.links).toContainEqual({ label: 'Tenant Management', href: 'https://tmw.example' });
    const services = res.body.groups.find((group: { id: string }) => group.id === 'services');
    expect(services.links).toEqual([
      { label: 'Tenant Service', href: 'https://tenant.example' },
      { label: 'Access Service', href: 'https://access.example' },
    ]);
  });

  it('shows infrastructure links to platform users only', async () => {
    const user = await request(createApp(signedInAs('none'))).get('/api/links');
    const operator = await request(createApp(signedInAs('operator'))).get('/api/links');

    expect(groupIds(user.body)).not.toContain('infra');
    expect(groupIds(operator.body)).toContain('infra');
  });
});

describe('POST /api/auth/logout', () => {
  it('signs out a user whose token can no longer be refreshed', async () => {
    process.env.KEYCLOAK_ISSUER = 'https://access.example/auth/realms/core';
    const expired = jwt.sign({ sub: 'user-1', exp: Math.floor(Date.now() / 1000) - 60 }, 'secret');
    const destroy = jest.fn((done: () => void) => done());
    const expiredSession: RequestHandler = (req, _res, next) => {
      req.session = {
        user: { sub: 'user-1', roles: [], platformRole: 'none' },
        accessToken: expired,
        refreshToken: 'refresh-1',
        destroy,
      } as unknown as typeof req.session;
      next();
    };

    const res = await request(createApp(expiredSession)).post('/api/auth/logout');

    expect(res.status).toBe(200);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(refreshTokens).not.toHaveBeenCalled();
  });
});

describe('sign-in routes', () => {
  it('are rate limited to 100 requests per 5 minutes', async () => {
    const app = createApp(signedInAs());
    for (let i = 0; i < 100; i++) {
      await request(app).get('/api/auth/config');
    }

    const res = await request(app).get('/api/auth/config');

    expect(res.status).toBe(429);
  });
});

describe('API rate limits', () => {
  it('limits each user to 600 API requests per 5 minutes', async () => {
    const signedInAsHeader: RequestHandler = (req, _res, next) => {
      req.session = {
        user: { sub: req.get('x-test-user'), roles: [], platformRole: 'none' },
      } as unknown as typeof req.session;
      next();
    };
    const app = createApp(signedInAsHeader);
    for (let i = 0; i < 600; i++) {
      await request(app).get('/api/a-route-added-later').set('x-test-user', 'user-1');
    }

    const res = await request(app).get('/api/a-route-added-later').set('x-test-user', 'user-1');
    const other = await request(app).get('/api/a-route-added-later').set('x-test-user', 'user-2');

    expect(res.status).toBe(429);
    expect(other.status).toBe(404);
  });

  it('limits the adoption scan to 10 requests per 5 minutes per user', async () => {
    jest.mocked(adspGet).mockResolvedValue({ results: [] });
    const app = createApp(signedInAs('operator'));
    for (let i = 0; i < 10; i++) {
      await request(app).get('/api/services/adoption?force=true');
    }

    const res = await request(app).get('/api/services/adoption?force=true');

    expect(res.status).toBe(429);
  });
});

describe('security headers', () => {
  it('sends a content security policy', async () => {
    const res = await request(createApp(signedInAs())).get('/health');

    expect(res.headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
  });
});
