import type { RequestHandler } from 'express';
import * as request from 'supertest';
import { adspGet } from './adsp/client';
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

const signedInRoutes = ['/api/tenants', '/api/discovery', '/api/announcements'];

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
    const res = await request(createApp(signedInAs('none')))[method](path).send({ title: 't', body: 'b' });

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
});
