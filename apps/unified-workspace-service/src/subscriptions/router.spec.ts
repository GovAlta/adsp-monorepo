import * as express from 'express';
import type { RequestHandler } from 'express';
import * as request from 'supertest';
import { adspGet, getServiceToken } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import '../auth/session';
import { createSubscriptionsRouter } from './router';

jest.mock('../adsp/client', () => ({
  ...jest.requireActual('../adsp/client'),
  adspGet: jest.fn(),
  getServiceToken: jest.fn(),
}));

const withSession =
  (session: { accessToken?: string } = {}): RequestHandler =>
  (req, _res, next) => {
    req.session = {
      user: session.accessToken ? { sub: 'user-1', email: 'pat@gov.ab.ca', roles: [] } : undefined,
      accessToken: session.accessToken,
    } as unknown as typeof req.session;
    next();
  };

function createApp(session?: { accessToken?: string }) {
  const app = express();
  app.use(withSession(session));
  app.use('/api/subscriptions', createSubscriptionsRouter());
  return app;
}

const memberships = {
  results: [
    { id: 'urn:t1', name: 'Alpha', realm: 'alpha', userId: 'alpha-user-1', roles: [] },
    { id: 'urn:t2', name: 'Beta', realm: 'beta', userId: 'beta-user-1', roles: [] },
  ],
};

describe('subscriptions router', () => {
  beforeAll(async () => {
    jest.mocked(adspGet).mockResolvedValueOnce([
      {
        service: 'tenant-service:v2',
        url: 'https://tenant.example/v2',
        urn: 'urn:ads:platform:tenant-service:v2',
      },
      {
        service: 'notification-service:v1',
        url: 'https://notification.example/v1',
        urn: 'urn:ads:platform:notification-service:v1',
      },
    ]);
    await loadDirectory('https://directory.example');
  });

  afterEach(() => {
    jest.mocked(adspGet).mockReset();
    jest.mocked(getServiceToken).mockReset();
  });

  it('reports memberships as unavailable without a signed-in access token', async () => {
    jest.mocked(adspGet).mockClear();

    const res = await request(createApp({})).get('/api/subscriptions');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ subscriptions: [], membershipsAvailable: false });
    expect(adspGet).not.toHaveBeenCalled();
  });

  it("aggregates each tenant's subscriptions, scoped to the caller's own subscriber record", async () => {
    jest.mocked(getServiceToken).mockResolvedValueOnce('service-token');
    jest.mocked(adspGet).mockImplementation((url: string) => {
      if (url.includes('/memberships')) return Promise.resolve(memberships);
      if (url.includes('userId=alpha-user-1')) {
        return Promise.resolve({
          id: 'subscriber-alpha',
          subscriptions: [
            {
              typeId: 'form-status-updates',
              type: { id: 'form-status-updates', name: 'Form status updates', channels: ['email'] },
            },
          ],
        });
      }
      if (url.includes('userId=beta-user-1')) {
        return Promise.resolve({
          id: 'subscriber-beta',
          subscriptions: [
            {
              typeId: 'payment-received',
              type: { id: 'payment-received', name: 'Payment received', channels: ['slack'] },
            },
          ],
        });
      }
      return Promise.reject(new Error('unexpected URL'));
    });

    const res = await request(createApp({ accessToken: 'user-token' })).get('/api/subscriptions');

    expect(res.status).toBe(200);
    expect(res.body.membershipsAvailable).toBe(true);
    expect(res.body.subscriptions).toEqual([
      {
        tenantId: 'urn:t1',
        tenantName: 'Alpha',
        typeName: 'Form status updates',
        channels: ['email'],
        subscriberId: 'subscriber-alpha',
      },
      {
        tenantId: 'urn:t2',
        tenantName: 'Beta',
        typeName: 'Payment received',
        channels: ['slack'],
        subscriberId: 'subscriber-beta',
      },
    ]);
  });

  it("reads memberships with the caller's own token, not the service token", async () => {
    jest.mocked(getServiceToken).mockResolvedValueOnce('service-token');
    jest.mocked(adspGet).mockResolvedValue(memberships);

    await request(createApp({ accessToken: 'user-token' })).get('/api/subscriptions');

    expect(adspGet).toHaveBeenCalledWith(expect.stringContaining('/memberships'), 'user-token');
  });

  it("calls notification-service with the service token, not the user's own token", async () => {
    jest.mocked(getServiceToken).mockResolvedValueOnce('service-token');
    jest
      .mocked(adspGet)
      .mockImplementation((url: string) =>
        url.includes('/memberships')
          ? Promise.resolve(memberships)
          : Promise.resolve({ id: 'subscriber-1', subscriptions: [] }),
      );

    await request(createApp({ accessToken: 'user-token' })).get('/api/subscriptions');

    expect(adspGet).toHaveBeenCalledWith(expect.stringContaining('/subscribers/for-user'), 'service-token');
  });

  it("never requests another tenant's subscriptions, so no other tenant appears in network traffic", async () => {
    jest.mocked(getServiceToken).mockResolvedValueOnce('service-token');
    jest
      .mocked(adspGet)
      .mockImplementation((url: string) =>
        url.includes('/memberships')
          ? Promise.resolve(memberships)
          : Promise.resolve({ id: 'subscriber-1', subscriptions: [] }),
      );

    await request(createApp({ accessToken: 'user-token' })).get('/api/subscriptions');

    const calledUrls = jest.mocked(adspGet).mock.calls.map(([url]) => url as string);
    expect(calledUrls.filter((url) => url.includes('/subscribers/for-user'))).toHaveLength(2);
    expect(calledUrls.some((url) => url.includes('userId=alpha-user-1'))).toBe(true);
    expect(calledUrls.some((url) => url.includes('userId=beta-user-1'))).toBe(true);
  });

  it('skips a tenant whose subscriber lookup fails, without failing the whole request', async () => {
    jest.mocked(getServiceToken).mockResolvedValueOnce('service-token');
    jest.mocked(adspGet).mockImplementation((url: string) => {
      if (url.includes('/memberships')) return Promise.resolve(memberships);
      if (url.includes('userId=alpha-user-1')) return Promise.reject(new Error('HTTP 404'));
      return Promise.resolve({
        id: 'subscriber-beta',
        subscriptions: [
          {
            typeId: 'payment-received',
            type: { id: 'payment-received', name: 'Payment received', channels: ['slack'] },
          },
        ],
      });
    });

    const res = await request(createApp({ accessToken: 'user-token' })).get('/api/subscriptions');

    expect(res.status).toBe(200);
    expect(res.body.subscriptions).toHaveLength(1);
    expect(res.body.subscriptions[0].tenantName).toBe('Beta');
  });

  it('returns a 502 when the service account token cannot be obtained', async () => {
    jest.mocked(getServiceToken).mockRejectedValueOnce(new Error('token request failed'));
    jest.mocked(adspGet).mockResolvedValueOnce(memberships);

    const res = await request(createApp({ accessToken: 'user-token' })).get('/api/subscriptions');

    expect(res.status).toBe(502);
  });

  it('reports memberships as unavailable when they fail to load, without failing the request', async () => {
    jest.mocked(adspGet).mockRejectedValueOnce(new Error('HTTP 502'));

    const res = await request(createApp({ accessToken: 'user-token' })).get('/api/subscriptions');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ subscriptions: [], membershipsAvailable: false });
  });
});
