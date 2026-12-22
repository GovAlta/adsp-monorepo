import type { RequestHandler } from 'express';
import * as request from 'supertest';
import { adspGet, adspPatch, getServiceToken } from './adsp/client';
import { loadDirectory } from './adsp/directory';
import { createApp } from './app';
import type { PlatformRole } from './access';
import { testUser } from './testing';

jest.mock('./adsp/client', () => ({
  ...jest.requireActual('./adsp/client'),
  getServiceToken: jest.fn().mockResolvedValue('service-token'),
  adspGet: jest.fn(),
  adspPatch: jest.fn(),
}));

const signedInAs =
  (platformRole?: PlatformRole): RequestHandler =>
  (req, _res, next) => {
    if (platformRole) {
      req.user = testUser({ platformRole });
    }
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
    { service: 'form-admin-app', url: 'https://form-admin.example', urn: 'urn:ads:platform:form-admin-app' },
    { service: 'form-app', url: 'https://form.example', urn: 'urn:ads:platform:form-app' },
    { service: 'task-app', url: 'https://task.example', urn: 'urn:ads:platform:task-app' },
    { service: 'sandbox-app', url: 'https://sandbox.example', urn: 'urn:ads:platform:sandbox-app' },
    { service: 'access-service', url: 'https://access.example', urn: 'urn:ads:platform:access-service' },
    {
      service: 'configuration-service:v2',
      url: 'https://configuration.example',
      urn: 'urn:ads:platform:configuration-service:v2',
    },
  ]);
  await loadDirectory('https://directory.example');
});

const signedInRoutes = ['/api/tenants', '/api/discovery', '/api/announcements', '/api/links', '/api/catalogue'];

const platformRoutes = ['/api/services/adoption', '/api/reports/tenants'];

const adminRoutes = ['/api/audit/actions', '/api/feedback', '/api/form-statistics', '/api/events'];

describe('workspace API access', () => {
  it.each([...signedInRoutes, ...platformRoutes, ...adminRoutes, '/api/a-route-added-later'])(
    'rejects %s without a signed-in user',
    async (path) => {
      const res = await request(createApp(signedInAs(), jest.fn())).get(path);

      expect(res.status).toBe(401);
    },
  );

  it.each([...platformRoutes, ...adminRoutes])('rejects %s for a user without a platform role', async (path) => {
    const res = await request(createApp(signedInAs('none'), jest.fn())).get(path);

    expect(res.status).toBe(403);
  });

  it.each(adminRoutes)('rejects %s for a platform operator', async (path) => {
    const res = await request(createApp(signedInAs('operator'), jest.fn())).get(path);

    expect(res.status).toBe(403);
  });

  it.each([
    ['post', '/api/announcements'],
    ['put', '/api/announcements/ann-1'],
    ['delete', '/api/announcements/ann-1'],
  ] as const)('rejects %s %s for a user without a platform role', async (method, path) => {
    const res = await request(createApp(signedInAs('none'), jest.fn()))
      [method](path)
      .send({ title: 't', body: 'b' });

    expect(res.status).toBe(403);
  });

  it('lets platform users post an announcement without a passphrase', async () => {
    const res = await request(createApp(signedInAs('operator'), jest.fn()))
      .post('/api/announcements')
      .send({ title: 'Maintenance', body: 'Tonight' });

    expect(res.status).toBe(201);
  });

  it('writes announcements with the service account token', async () => {
    await request(createApp(signedInAs('operator'), jest.fn()))
      .post('/api/announcements')
      .send({ title: 'Maintenance', body: 'Tonight' });

    expect(adspPatch).toHaveBeenCalledWith(expect.any(String), expect.anything(), 'service-token');
  });

  it('rejects a title over 200 characters', async () => {
    const res = await request(createApp(signedInAs('operator'), jest.fn()))
      .post('/api/announcements')
      .send({ title: 'a'.repeat(201), body: 'b' });

    expect(res.status).toBe(400);
  });

  it('rejects a body over 5000 characters', async () => {
    const res = await request(createApp(signedInAs('operator'), jest.fn()))
      .post('/api/announcements')
      .send({ title: 't', body: 'b'.repeat(5001) });

    expect(res.status).toBe(400);
  });

  it('keeps the health check public', async () => {
    const res = await request(createApp(signedInAs(), jest.fn())).get('/health');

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
        : String(url).endsWith('?status=archived')
          ? Promise.resolve({ results: [] })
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
    const res = await request(createApp(signedInAs('none'), jest.fn())).get('/api/tenants');

    expect(res.body).toMatchObject({
      tenants: [{ id: 'urn:t1', name: 'Tenant 1', realm: 'r1', status: 'active', roles: tenantAdmin }],
      total: 1,
      membershipsAvailable: true,
    });
    expect(adspGet).toHaveBeenCalledWith(membershipsUrl, 'user-token');
    expect(adspGet).toHaveBeenCalledTimes(1);
  });

  it('gives platform users every tenant, read with their own token, with their roles where they are a member', async () => {
    const res = await request(createApp(signedInAs('operator'), jest.fn())).get('/api/tenants');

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

    const user = await request(createApp(signedInAs('none'), jest.fn())).get('/api/tenants');
    const operator = await request(createApp(signedInAs('operator'), jest.fn())).get('/api/tenants');

    expect(user.body).toMatchObject({ tenants: [], membershipsAvailable: false });
    expect(operator.body).toMatchObject({ total: 2, membershipsAvailable: false });
  });

  it('never returns tenant admin emails', async () => {
    const res = await request(createApp(signedInAs('admin'), jest.fn())).get('/api/tenants');

    expect(res.body.tenants).toHaveLength(2);
    expect(JSON.stringify(res.body)).not.toContain('admin@gov.ab.ca');
  });

  it('links each tenant to its tenant admin page from the directory', async () => {
    const res = await request(createApp(signedInAs('admin'), jest.fn())).get('/api/tenants');

    expect(res.body.tenants[0].openUrl).toBe('https://tmw.example/admin?realm=r1');
  });
});

describe('GET /api/links', () => {
  const groupIds = (body: { groups: Array<{ id: string }> }) => body.groups.map((group) => group.id);

  const appLabels = (body: { groups: Array<{ id: string; links: Array<{ label: string }> }> }) =>
    body.groups.find((group) => group.id === 'apps')?.links.map((link) => link.label);

  it('builds app and service links from the directory', async () => {
    const res = await request(createApp(signedInAs('admin'), jest.fn())).get('/api/links');

    expect(res.body.tenantAdminUrl).toBe('https://tmw.example');
    expect(res.body.formAdminUrl).toBe('https://form-admin.example');
    expect(res.body.formAppUrl).toBe('https://form.example');
    expect(res.body.subscriberAppUrl).toBeNull();
    const apps = res.body.groups.find((group: { id: string }) => group.id === 'apps');
    expect(apps.links).toContainEqual({ label: 'Tenant Management', href: 'https://tmw.example' });
    const services = res.body.groups.find((group: { id: string }) => group.id === 'services');
    expect(services.links).toEqual([
      { label: 'Tenant Service', href: 'https://tenant.example' },
      { label: 'Access Service', href: 'https://access.example' },
    ]);
  });

  describe('tenant metrics', () => {
    afterEach(() => {
      delete process.env.TENANT_METRICS_URL;
    });

    it('links to the tenant metrics gateway where it is set', async () => {
      process.env.TENANT_METRICS_URL = 'https://metrics.example/';

      const res = await request(createApp(signedInAs('none'), jest.fn())).get('/api/links');

      expect(res.body.tenantMetricsUrl).toBe('https://metrics.example');
    });

    it.each([undefined, '', 'http://metrics.example'])('has no tenant metrics link for %p', async (url) => {
      if (url !== undefined) {
        process.env.TENANT_METRICS_URL = url;
      }

      const res = await request(createApp(signedInAs('none'), jest.fn())).get('/api/links');

      expect(res.body.tenantMetricsUrl).toBeNull();
    });
  });

  it('shows infrastructure links to platform users only', async () => {
    const user = await request(createApp(signedInAs('none'), jest.fn())).get('/api/links');
    const operator = await request(createApp(signedInAs('operator'), jest.fn())).get('/api/links');

    expect(groupIds(user.body)).not.toContain('infra');
    expect(groupIds(operator.body)).toContain('infra');
  });

  describe('app links by role', () => {
    const membershipsUrl = 'https://tenant.example/api/tenant/v2/memberships';

    function memberOf(...roles: string[]) {
      jest
        .mocked(adspGet)
        .mockImplementation((url) =>
          url === membershipsUrl
            ? Promise.resolve({ results: [{ id: 'urn:t1', name: 'Tenant 1', realm: 'r1', roles }] })
            : Promise.resolve({ results: [] }),
        );
    }

    it('shows every app to platform users', async () => {
      const res = await request(createApp(signedInAs('operator'), jest.fn())).get('/api/links');

      expect(appLabels(res.body)).toEqual(['Tenant Management', 'Form Admin', 'Form App', 'Task', 'Sandbox']);
    });

    it('shows the apps that need no role to a user who holds none of the admin roles', async () => {
      memberOf();

      const res = await request(createApp(signedInAs('none'), jest.fn())).get('/api/links');

      expect(appLabels(res.body)).toEqual(['Form App', 'Sandbox']);
    });

    it('shows an admin app to a user who holds its role in a tenant', async () => {
      memberOf('urn:ads:platform:tenant-service:tenant-admin', 'urn:ads:platform:form-service:form-admin');

      const res = await request(createApp(signedInAs('none'), jest.fn())).get('/api/links');

      expect(appLabels(res.body)).toEqual(['Tenant Management', 'Form Admin', 'Form App', 'Sandbox']);
    });
  });
});

describe('API rate limits', () => {
  it('limits each user to 600 API requests per 5 minutes', async () => {
    const signedInAsHeader: RequestHandler = (req, _res, next) => {
      req.user = testUser({ id: req.get('x-test-user') ?? '' });
      next();
    };
    const app = createApp(signedInAsHeader, jest.fn());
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
    const app = createApp(signedInAs('operator'), jest.fn());
    for (let i = 0; i < 10; i++) {
      await request(app).get('/api/services/adoption?force=true');
    }

    const res = await request(app).get('/api/services/adoption?force=true');

    expect(res.status).toBe(429);
  });
});

describe('security headers', () => {
  it('sends a content security policy', async () => {
    const res = await request(createApp(signedInAs(), jest.fn())).get('/health');

    expect(res.headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
  });
});
