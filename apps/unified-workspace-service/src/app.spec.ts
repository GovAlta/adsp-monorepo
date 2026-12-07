import type { RequestHandler } from 'express';
import * as request from 'supertest';
import { adspGet } from './adsp/client';
import { loadDirectory } from './adsp/directory';
import { createApp } from './app';
import type { PlatformRole } from './session/router';

jest.mock('./adsp/client', () => ({
  ...jest.requireActual('./adsp/client'),
  getServiceToken: jest.fn().mockResolvedValue('service-token'),
  adspGet: jest.fn(),
}));

const signedInAs =
  (platformRole?: PlatformRole): RequestHandler =>
  (req, _res, next) => {
    const user = platformRole && { sub: 'user-1', email: 'pat@gov.ab.ca', roles: [], platformRole };
    req.session = { user } as unknown as typeof req.session;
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

const signedInRoutes = ['/api/tenants', '/api/discovery', '/api/announcements', '/api/links', '/api/catalogue'];

const platformRoutes = [
  '/api/metrics/platform',
  '/api/audit',
  '/api/subscriptions',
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
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(adspGet).mockResolvedValue({
      results: [{ id: 'urn:t1', name: 'Tenant 1', realm: 'r1', adminEmail: 'admin@gov.ab.ca', status: 'active' }],
    });
  });

  it('gives users without a platform role no tenants', async () => {
    const res = await request(createApp(signedInAs('none'))).get('/api/tenants?source=real');

    expect(res.body).toMatchObject({ tenants: [], total: 0 });
    expect(adspGet).not.toHaveBeenCalled();
  });

  it('never returns tenant admin emails', async () => {
    const res = await request(createApp(signedInAs('admin'))).get('/api/tenants?source=real');

    expect(res.body.tenants).toHaveLength(1);
    expect(JSON.stringify(res.body)).not.toContain('admin@gov.ab.ca');
  });

  it('links each tenant to its tenant admin page from the directory', async () => {
    const res = await request(createApp(signedInAs('admin'))).get('/api/tenants?source=real');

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
