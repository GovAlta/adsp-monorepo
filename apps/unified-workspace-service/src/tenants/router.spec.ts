import * as express from 'express';
import type { RequestHandler } from 'express';
import * as request from 'supertest';
import { adspGet } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { testUser } from '../testing';
import { createTenantsRouter } from './router';

jest.mock('../adsp/client', () => ({
  ...jest.requireActual('../adsp/client'),
  adspGet: jest.fn(),
  getServiceToken: jest.fn().mockResolvedValue('service-token'),
}));

type TestUser = { platformRole?: 'admin' | 'operator' | 'none'; accessToken?: string };

const withUser =
  (user: TestUser = {}): RequestHandler =>
  (req, _res, next) => {
    if (user.platformRole) {
      req.user = testUser({ platformRole: user.platformRole, bearer: user.accessToken ?? '' });
    }
    next();
  };

function createApp(user?: TestUser) {
  const app = express();
  app.use(withUser(user));
  app.use('/api/tenants', createTenantsRouter());
  return app;
}

const memberships = {
  results: [
    { id: 't1', name: 'Alpha', realm: 'alpha', roles: ['urn:ads:platform:tenant-service:tenant-admin'] },
    { id: 't2', name: 'Beta', realm: 'beta', roles: [] },
  ],
};

const allTenants = {
  results: [
    { id: 't1', name: 'Alpha', realm: 'alpha', status: 'active' },
    { id: 't2', name: 'Beta', realm: 'beta', status: 'active' },
    { id: 't3', name: 'Gamma', realm: 'gamma', status: 'inactive' },
  ],
};

describe('tenants router', () => {
  beforeAll(async () => {
    jest.mocked(adspGet).mockResolvedValueOnce([
      { service: 'tenant-service:v2', url: 'https://tenant.example/v2', urn: 'urn:ads:platform:tenant-service:v2' },
      { service: 'tenant-app', url: 'https://tmw.example', urn: 'urn:ads:platform:tenant-app' },
    ]);
    await loadDirectory('https://directory.example');
  });

  afterEach(() => {
    jest.mocked(adspGet).mockReset();
  });

  describe('for a user without a platform role', () => {
    it('only returns the tenants they are a member of', async () => {
      jest.mocked(adspGet).mockResolvedValueOnce(memberships);

      const res = await request(createApp({ platformRole: 'none', accessToken: 'user-token' })).get('/api/tenants');

      expect(res.status).toBe(200);
      expect(res.body.tenants.map((t: { name: string }) => t.name)).toEqual(['Alpha', 'Beta']);
    });

    it('never requests the full tenant list, so no other tenant appears in network traffic', async () => {
      jest.mocked(adspGet).mockResolvedValueOnce(memberships);

      await request(createApp({ platformRole: 'none', accessToken: 'user-token' })).get('/api/tenants');

      expect(adspGet).toHaveBeenCalledTimes(1);
      expect(adspGet).toHaveBeenCalledWith(expect.stringContaining('/memberships'), 'user-token');
    });

    it('treats a user with no platform role set like one without a platform role', async () => {
      jest.mocked(adspGet).mockResolvedValueOnce(memberships);
      const app = express();
      app.use((req, _res, next) => {
        req.user = { ...testUser(), platformRole: undefined };
        next();
      });
      app.use('/api/tenants', createTenantsRouter());

      const res = await request(app).get('/api/tenants');

      expect(res.body.tenants.map((t: { name: string }) => t.name)).toEqual(['Alpha', 'Beta']);
      expect(adspGet).toHaveBeenCalledTimes(1);
    });

    it('gives each tenant its own roles from the membership', async () => {
      jest.mocked(adspGet).mockResolvedValueOnce(memberships);

      const res = await request(createApp({ platformRole: 'none', accessToken: 'user-token' })).get('/api/tenants');

      const alpha = res.body.tenants.find((t: { name: string }) => t.name === 'Alpha');
      expect(alpha.roles).toEqual(['urn:ads:platform:tenant-service:tenant-admin']);
    });
  });

  describe('for a platform user', () => {
    it('returns every tenant, not just the ones they belong to', async () => {
      jest.mocked(adspGet).mockResolvedValueOnce(memberships).mockResolvedValueOnce(allTenants);

      const res = await request(createApp({ platformRole: 'admin', accessToken: 'user-token' })).get('/api/tenants');

      expect(res.body.tenants.map((t: { name: string }) => t.name)).toEqual(['Alpha', 'Beta', 'Gamma']);
    });

    it("marks tenants they aren't a member of with no roles", async () => {
      jest.mocked(adspGet).mockResolvedValueOnce(memberships).mockResolvedValueOnce(allTenants);

      const res = await request(createApp({ platformRole: 'admin', accessToken: 'user-token' })).get('/api/tenants');

      const gamma = res.body.tenants.find((t: { name: string }) => t.name === 'Gamma');
      expect(gamma.roles).toBeNull();
    });

    it('includes archived tenants as deleted for a platform admin, read with the service account', async () => {
      jest
        .mocked(adspGet)
        .mockResolvedValueOnce(memberships)
        .mockResolvedValueOnce(allTenants)
        .mockResolvedValueOnce({ results: [{ id: 't4', name: 'Delta', realm: 'delta', status: 'archived' }] });

      const res = await request(createApp({ platformRole: 'admin', accessToken: 'user-token' })).get('/api/tenants');

      const delta = res.body.tenants.find((t: { name: string }) => t.name === 'Delta');
      expect(delta.status).toBe('deleted');
      expect(adspGet).toHaveBeenCalledWith('https://tenant.example/v2/tenants?status=archived', 'service-token');
    });

    it('does not list archived tenants for a platform operator', async () => {
      jest.mocked(adspGet).mockResolvedValueOnce(memberships).mockResolvedValueOnce(allTenants);

      const res = await request(createApp({ platformRole: 'operator', accessToken: 'user-token' })).get('/api/tenants');

      expect(res.body.tenants.map((t: { name: string }) => t.name)).toEqual(['Alpha', 'Beta', 'Gamma']);
      expect(adspGet).not.toHaveBeenCalledWith(expect.stringContaining('status=archived'), expect.anything());
    });

    it('still lists the other tenants when the archived tenants cannot be read', async () => {
      jest
        .mocked(adspGet)
        .mockResolvedValueOnce(memberships)
        .mockResolvedValueOnce(allTenants)
        .mockRejectedValueOnce(new Error('HTTP 401'));

      const res = await request(createApp({ platformRole: 'admin', accessToken: 'user-token' })).get('/api/tenants');

      expect(res.status).toBe(200);
      expect(res.body.tenants.map((t: { name: string }) => t.name)).toEqual(['Alpha', 'Beta', 'Gamma']);
    });
  });

  it("builds the manage link from the directory's tenant-app URL", async () => {
    jest.mocked(adspGet).mockResolvedValueOnce(memberships);

    const res = await request(createApp({ platformRole: 'none', accessToken: 'user-token' })).get('/api/tenants');

    const alpha = res.body.tenants.find((t: { name: string }) => t.name === 'Alpha');
    expect(alpha.openUrl).toBe('https://tmw.example/admin?realm=alpha');
  });

  it('reports memberships as unavailable when they fail to load, without failing the request', async () => {
    jest.mocked(adspGet).mockRejectedValueOnce(new Error('HTTP 502'));

    const res = await request(createApp({ platformRole: 'none', accessToken: 'user-token' })).get('/api/tenants');

    expect(res.status).toBe(200);
    expect(res.body.membershipsAvailable).toBe(false);
    expect(res.body.tenants).toEqual([]);
  });

  it('reports memberships as unavailable without a signed-in access token', async () => {
    const res = await request(createApp({ platformRole: 'none' })).get('/api/tenants');

    expect(res.body.membershipsAvailable).toBe(false);
    expect(adspGet).not.toHaveBeenCalled();
  });

  it('filters by name', async () => {
    jest.mocked(adspGet).mockResolvedValueOnce(memberships);

    const res = await request(createApp({ platformRole: 'none', accessToken: 'user-token' })).get(
      '/api/tenants?search=alpha',
    );

    expect(res.body.tenants.map((t: { name: string }) => t.name)).toEqual(['Alpha']);
  });

  it('filters by status', async () => {
    jest.mocked(adspGet).mockResolvedValueOnce(memberships).mockResolvedValueOnce(allTenants);

    const res = await request(createApp({ platformRole: 'admin', accessToken: 'user-token' })).get(
      '/api/tenants?status=inactive',
    );

    expect(res.body.tenants.map((t: { name: string }) => t.name)).toEqual(['Gamma']);
  });

  it('returns a 502 when the tenant list fails to load for a platform user', async () => {
    jest.mocked(adspGet).mockResolvedValueOnce(memberships).mockRejectedValueOnce(new Error('HTTP 502'));

    const res = await request(createApp({ platformRole: 'admin', accessToken: 'user-token' })).get('/api/tenants');

    expect(res.status).toBe(502);
  });
});
