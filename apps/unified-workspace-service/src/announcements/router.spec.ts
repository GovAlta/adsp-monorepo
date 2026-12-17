import * as express from 'express';
import type { RequestHandler } from 'express';
import * as request from 'supertest';
import { adspGet, adspPatch, adspPost, getServiceToken } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { testUser } from '../testing';
import { broadcastNotificationType } from './broadcast';
import { createAnnouncementsRouter } from './router';

jest.mock('../adsp/client', () => ({
  ...jest.requireActual('../adsp/client'),
  getServiceToken: jest.fn().mockResolvedValue('service-token'),
  adspGet: jest.fn(),
  adspPatch: jest.fn(),
  adspPost: jest.fn(),
}));

type PlatformRole = 'admin' | 'operator' | 'none';

const withUser =
  (platformRole: PlatformRole): RequestHandler =>
  (req, _res, next) => {
    req.user = { ...testUser({ platformRole }), name: 'Pat Admin' };
    next();
  };

function createApp(platformRole: PlatformRole = 'admin') {
  const app = express();
  app.use(express.json());
  app.use(withUser(platformRole));
  app.use('/api/announcements', createAnnouncementsRouter());
  return app;
}

const announcement = {
  id: 'ann-1',
  title: 'Keycloak upgrade',
  body: 'Action needed.',
  priority: 'critical',
  createdAt: '2026-12-11T00:00:00.000Z',
  author: 'Pat Admin',
};

const tenants = [
  { id: 'urn:ads:platform:tenant-service:v2:/tenants/a', name: 'Alpha', realm: 'alpha', adminEmail: 'a@gov.ab.ca' },
  { id: 'urn:ads:platform:tenant-service:v2:/tenants/b', name: 'Beta', realm: 'beta', adminEmail: 'b@gov.ab.ca' },
  { id: 'urn:ads:platform:tenant-service:v2:/tenants/c', name: 'Gamma', realm: 'gamma' },
];

let records: Record<string, unknown> = {};
let valueEvents: Record<string, boolean> = {};

function mockPlatform() {
  jest.mocked(adspGet).mockImplementation(async (url: string) => {
    if (url.includes('/configuration/unified-workspace-service/announcements/latest')) {
      return { items: [{ ...announcement }] };
    }
    if (url.includes('/configuration/unified-workspace-service/announcement-broadcasts/latest')) {
      return { broadcasts: records };
    }
    if (url.endsWith('/tenants')) {
      return { results: tenants };
    }
    if (url.includes('/value/v1/event-service/values/event')) {
      const params = new URL(url).searchParams;
      const name = JSON.parse(params.get('context') ?? '{}').name;
      const found = valueEvents[`${params.get('correlationId')}|${name}`];
      return { 'event-service': { event: found ? [{}] : [] } };
    }
    throw new Error(`Unexpected GET ${url}`);
  });
  jest.mocked(adspPatch).mockImplementation(async (url: string, body: unknown) => {
    const { operation, configuration } = body as {
      operation: string;
      configuration?: { broadcasts?: Record<string, unknown> };
    };
    if (url.endsWith('/announcement-broadcasts') && operation === 'REPLACE') {
      records = configuration?.broadcasts ?? {};
    }
    return {};
  });
  jest.mocked(adspPost).mockResolvedValue(undefined);
}

describe('announcements router broadcast', () => {
  beforeAll(async () => {
    jest.mocked(adspGet).mockResolvedValueOnce(
      ['configuration-service:v2', 'tenant-service:v2', 'event-service', 'value-service'].map((service) => ({
        service,
        url: `https://${service.replace(':', '-')}.example`,
        urn: `urn:ads:platform:${service}`,
      })),
    );
    await loadDirectory('https://directory.example');
  });

  beforeEach(() => {
    records = {};
    valueEvents = {};
    jest.mocked(adspGet).mockReset();
    jest.mocked(adspPatch).mockReset();
    jest.mocked(adspPost).mockReset();
    mockPlatform();
  });

  describe('POST /:id/broadcast', () => {
    it('is limited to platform users', async () => {
      const res = await request(createApp('none'))
        .post('/api/announcements/ann-1/broadcast')
        .send({ tenantIds: 'all' });

      expect(res.status).toBe(403);
      expect(adspPost).not.toHaveBeenCalled();
    });

    it.each([[undefined], [[]], ['everyone'], [42]])('rejects tenantIds of %p', async (tenantIds) => {
      const res = await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds });

      expect(res.status).toBe(400);
    });

    it('responds 404 for an unknown announcement', async () => {
      const res = await request(createApp()).post('/api/announcements/missing/broadcast').send({ tenantIds: 'all' });

      expect(res.status).toBe(404);
    });

    it('responds 400 when a requested tenant does not exist', async () => {
      const res = await request(createApp())
        .post('/api/announcements/ann-1/broadcast')
        .send({ tenantIds: [tenants[0].id, 'urn:ads:platform:tenant-service:v2:/tenants/unknown'] });

      expect(res.status).toBe(400);
      expect(adspPost).not.toHaveBeenCalled();
    });

    it('registers the platform-broadcast notification type as an email type addressed from the event', async () => {
      await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      expect(adspPatch).toHaveBeenCalledWith(
        'https://configuration-service-v2.example/configuration/platform/notification-service',
        {
          operation: 'UPDATE',
          update: {
            'platform-broadcast': expect.objectContaining({
              channels: ['email'],
              addressPath: 'recipientEmail',
              publicSubscribe: false,
              subscriberRoles: [],
            }),
          },
        },
        'service-token',
      );
    });

    it('addresses the notification from a property the event payload sets', async () => {
      await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      const [, event] = jest.mocked(adspPost).mock.calls[0];
      expect((event as { payload: object }).payload).toHaveProperty(broadcastNotificationType.addressPath);
    });

    it('sends one event per tenant with an admin email, as the service account', async () => {
      const res = await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      expect(res.status).toBe(201);
      expect(adspPost).toHaveBeenCalledTimes(2);
      expect(adspPost).toHaveBeenCalledWith(
        'https://event-service.example/event/v1/events',
        expect.objectContaining({
          namespace: 'unified-workspace-service',
          name: 'announcement-broadcast',
          tenantId: tenants[0].id,
          correlationId: `ann-1:${tenants[0].id}`,
          payload: {
            title: 'Keycloak upgrade',
            body: 'Action needed.',
            paragraphs: [['Action needed.']],
            priority: 'critical',
            tenantName: 'Alpha',
            recipientEmail: 'a@gov.ab.ca',
            sentBy: { name: 'Pat Admin', email: 'pat@gov.ab.ca' },
          },
        }),
        'service-token',
      );
    });

    it('lets a platform operator broadcast without any elevated token of their own', async () => {
      const res = await request(createApp('operator'))
        .post('/api/announcements/ann-1/broadcast')
        .send({ tenantIds: 'all' });

      expect(res.status).toBe(201);
      jest.mocked(adspPost).mock.calls.forEach(([, , token]) => expect(token).toBe('service-token'));
    });

    it('reports tenants without an admin email as skipped', async () => {
      const res = await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      expect(res.body.sent.map((t: { name: string }) => t.name)).toEqual(['Alpha', 'Beta']);
      expect(res.body.skipped.map((t: { name: string }) => t.name)).toEqual(['Gamma']);
      expect(res.body.failed).toEqual([]);
    });

    it('sends only to the selected tenants', async () => {
      const res = await request(createApp())
        .post('/api/announcements/ann-1/broadcast')
        .send({ tenantIds: [tenants[1].id] });

      expect(res.status).toBe(201);
      expect(adspPost).toHaveBeenCalledTimes(1);
      expect(res.body.sent.map((t: { name: string }) => t.name)).toEqual(['Beta']);
    });

    it('lets another broadcast of the same announcement through only once', async () => {
      await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });
      const res = await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      expect(res.status).toBe(409);
      expect(adspPost).toHaveBeenCalledTimes(2);
    });

    it('records the broadcast, including tenants skipped for having no email', async () => {
      await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      expect(records['ann-1']).toEqual(
        expect.objectContaining({
          sentBy: { name: 'Pat Admin', email: 'pat@gov.ab.ca' },
          tenants: [
            { id: tenants[0].id, name: 'Alpha', outcome: 'queued' },
            { id: tenants[1].id, name: 'Beta', outcome: 'queued' },
            { id: tenants[2].id, name: 'Gamma', outcome: 'no-email' },
          ],
        }),
      );
    });

    it('does not write anything about the broadcast into the publicly readable announcements', async () => {
      await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      expect(adspPatch).not.toHaveBeenCalledWith(
        'https://configuration-service-v2.example/configuration/unified-workspace-service/announcements',
        expect.anything(),
        expect.anything(),
      );
    });

    it('responds 502 with the cause when no event could be sent', async () => {
      jest.mocked(adspPost).mockRejectedValue(new Error('returned HTTP 403: forbidden'));

      const res = await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      expect(res.status).toBe(502);
      expect(res.body.detail).toContain('HTTP 403');
      expect(records['ann-1']).toBeUndefined();
    });

    it('reports a tenant whose event was rejected as failed while sending the rest', async () => {
      jest.mocked(adspPost).mockRejectedValueOnce(new Error('returned HTTP 503')).mockResolvedValue(undefined);

      const res = await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      expect(res.status).toBe(201);
      expect(res.body.failed.map((t: { name: string }) => t.name)).toEqual(['Alpha']);
      expect(res.body.sent.map((t: { name: string }) => t.name)).toEqual(['Beta']);
    });
  });

  describe('GET /', () => {
    it('marks broadcast announcements for a platform user', async () => {
      await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      const res = await request(createApp()).get('/api/announcements');

      expect(res.body.announcements).toEqual([expect.objectContaining({ id: 'ann-1', broadcast: true })]);
    });

    it('marks announcements that were not broadcast as such for a platform user', async () => {
      const res = await request(createApp()).get('/api/announcements');

      expect(res.body.announcements).toEqual([expect.objectContaining({ id: 'ann-1', broadcast: false })]);
    });

    it('does not pass on a broadcast flag stored with the announcement to other users', async () => {
      jest.mocked(adspGet).mockImplementation(async (url: string) => {
        if (url.includes('/announcements/latest')) return { items: [{ ...announcement, broadcast: true }] };
        throw new Error(`Unexpected GET ${url}`);
      });

      const res = await request(createApp('none')).get('/api/announcements');

      expect(res.body.announcements[0]).not.toHaveProperty('broadcast');
    });

    it('gives other users no broadcast information, and never reads the broadcast records for them', async () => {
      await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });
      jest.mocked(adspGet).mockClear();

      const res = await request(createApp('none')).get('/api/announcements');

      expect(res.body.announcements[0]).not.toHaveProperty('broadcast');
      expect(adspGet).not.toHaveBeenCalledWith(expect.stringContaining('announcement-broadcasts'), expect.anything());
    });
  });

  describe('GET /broadcast-tenants', () => {
    it('is limited to platform users', async () => {
      const res = await request(createApp('none')).get('/api/announcements/broadcast-tenants');

      expect(res.status).toBe(403);
      expect(adspGet).not.toHaveBeenCalled();
    });

    it('lists every tenant with its admin email, or null when it has none', async () => {
      const res = await request(createApp()).get('/api/announcements/broadcast-tenants');

      expect(res.body.tenants).toEqual([
        { id: tenants[0].id, name: 'Alpha', adminEmail: 'a@gov.ab.ca' },
        { id: tenants[1].id, name: 'Beta', adminEmail: 'b@gov.ab.ca' },
        { id: tenants[2].id, name: 'Gamma', adminEmail: null },
      ]);
    });

    it('reads the tenants with the service account token and does not let them be cached', async () => {
      const res = await request(createApp()).get('/api/announcements/broadcast-tenants');

      expect(adspGet).toHaveBeenCalledWith('https://tenant-service-v2.example/tenants', 'service-token');
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('responds 502 when the tenants cannot be read', async () => {
      jest.mocked(adspGet).mockRejectedValue(new Error('HTTP 500'));

      const res = await request(createApp()).get('/api/announcements/broadcast-tenants');

      expect(res.status).toBe(502);
    });
  });

  describe('GET /:id/broadcast-status', () => {
    const sendBroadcast = () =>
      request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

    it('reports a tenant whose event was rejected as failed without reading the event log for it', async () => {
      jest.mocked(adspPost).mockRejectedValueOnce(new Error('returned HTTP 503')).mockResolvedValue(undefined);
      await sendBroadcast();
      jest.mocked(adspGet).mockClear();

      const res = await request(createApp()).get('/api/announcements/ann-1/broadcast-status');

      expect(res.body.tenants.find((t: { name: string }) => t.name === 'Alpha').status).toBe('failed');
      const readForAlpha = jest
        .mocked(adspGet)
        .mock.calls.filter(([called]) => called.includes(encodeURIComponent(tenants[0].id)));
      expect(readForAlpha).toHaveLength(0);
    });

    it('reports every tenant when there are more than one batch of them', async () => {
      await sendBroadcast();
      records['ann-1'] = {
        ...(records['ann-1'] as object),
        tenants: Array.from({ length: 25 }, (_, index) => ({
          id: `urn:ads:platform:tenant-service:v2:/tenants/${index}`,
          name: `Tenant ${index}`,
          outcome: 'queued',
        })),
      };

      const res = await request(createApp()).get('/api/announcements/ann-1/broadcast-status');

      expect(res.status).toBe(200);
      expect(res.body.tenants).toHaveLength(25);
      expect(res.body.tenants.every((t: { status: string }) => t.status === 'pending')).toBe(true);
    });

    it('responds 502 when the event log fails for another reason than permission', async () => {
      await sendBroadcast();
      const read = jest.mocked(adspGet).getMockImplementation() as (url: string) => Promise<unknown>;
      jest.mocked(adspGet).mockImplementation(async (url: string) => {
        if (url.includes('/value/v1/')) throw new Error(`ADSP API ${url} returned HTTP 500: too many clients`);
        return read(url);
      });

      const res = await request(createApp()).get('/api/announcements/ann-1/broadcast-status');

      expect(res.status).toBe(502);
      expect(res.body.error).toBe('Failed to read broadcast status');
    });

    it('is limited to platform users', async () => {
      const res = await request(createApp('none')).get('/api/announcements/ann-1/broadcast-status');

      expect(res.status).toBe(403);
    });

    it('responds 404 when the announcement was not broadcast', async () => {
      const res = await request(createApp()).get('/api/announcements/ann-1/broadcast-status');

      expect(res.status).toBe(404);
    });

    it('reports each tenant as sent, failed, pending or without an email', async () => {
      await sendBroadcast();
      valueEvents[`ann-1:${tenants[0].id}|notification-sent`] = true;
      valueEvents[`ann-1:${tenants[1].id}|notification-send-failed`] = true;
      records['ann-1'] = {
        ...(records['ann-1'] as object),
        tenants: [
          { id: tenants[0].id, name: 'Alpha', outcome: 'queued' },
          { id: tenants[1].id, name: 'Beta', outcome: 'queued' },
          { id: tenants[2].id, name: 'Gamma', outcome: 'no-email' },
          { id: 'urn:ads:platform:tenant-service:v2:/tenants/d', name: 'Delta', outcome: 'queued' },
        ],
      };

      const res = await request(createApp()).get('/api/announcements/ann-1/broadcast-status');

      expect(res.status).toBe(200);
      expect(res.body.tenants.map((t: { name: string; status: string }) => [t.name, t.status])).toEqual([
        ['Alpha', 'sent'],
        ['Beta', 'failed'],
        ['Gamma', 'no-email'],
        ['Delta', 'pending'],
      ]);
    });

    it('queries the event log as the service account, in the tenant the notification was sent for', async () => {
      await sendBroadcast();

      await request(createApp()).get('/api/announcements/ann-1/broadcast-status');

      const url = jest
        .mocked(adspGet)
        .mock.calls.map(([called]) => called)
        .find((called) => called.includes('/value/v1/event-service/values/event'));
      const params = new URL(url as string).searchParams;
      expect(params.get('tenantId')).toBe(tenants[0].id);
      expect(params.get('correlationId')).toBe(`ann-1:${tenants[0].id}`);
      expect(jest.mocked(adspGet).mock.calls.find(([called]) => called === url)?.[1]).toBe('service-token');
    });

    it('points to the value-reader role when the event log refuses the service account', async () => {
      await sendBroadcast();
      const read = jest.mocked(adspGet).getMockImplementation() as (url: string) => Promise<unknown>;
      jest.mocked(adspGet).mockImplementation(async (url: string) => {
        if (url.includes('/value/v1/')) throw new Error(`ADSP API ${url} returned HTTP 401: Unauthorized`);
        return read(url);
      });

      const res = await request(createApp()).get('/api/announcements/ann-1/broadcast-status');

      expect(res.status).toBe(403);
      expect(res.body.error).toContain('value-reader role on value-service');
    });

    it('does not read the event log for a tenant that was never sent an event', async () => {
      await sendBroadcast();
      jest.mocked(adspGet).mockClear();

      await request(createApp()).get('/api/announcements/ann-1/broadcast-status');

      const eventLogReads = jest
        .mocked(adspGet)
        .mock.calls.filter(([called]) => called.includes(encodeURIComponent(tenants[2].id)));
      expect(eventLogReads).toHaveLength(0);
    });
  });

  describe('writing announcements', () => {
    const configurationWrites = () =>
      jest.mocked(adspPatch).mock.calls.filter(([url]) => url.endsWith('/unified-workspace-service/announcements'));

    it('registers the announcements for anonymous read with the service account token', async () => {
      await request(createApp('operator')).post('/api/announcements').send({ title: 't', body: 'b' });

      const registration = jest
        .mocked(adspPatch)
        .mock.calls.find(([url]) => url.endsWith('/configuration/platform/configuration-service'));
      expect(registration?.[2]).toBe('service-token');
    });

    it.each([
      ['creates', (app: express.Express) => request(app).post('/api/announcements').send({ title: 't', body: 'b' })],
      [
        'updates',
        (app: express.Express) => request(app).put('/api/announcements/ann-1').send({ title: 't', body: 'b' }),
      ],
      ['deletes', (app: express.Express) => request(app).delete('/api/announcements/ann-1')],
    ])('%s an announcement with the service account token', async (_name, send) => {
      await send(createApp('operator'));

      expect(getServiceToken).toHaveBeenCalled();
      expect(configurationWrites()).toHaveLength(1);
      expect(configurationWrites()[0][2]).toBe('service-token');
    });

    it('does not write anything for a user without a platform role', async () => {
      const res = await request(createApp('none')).post('/api/announcements').send({ title: 't', body: 'b' });

      expect(res.status).toBe(403);
      expect(adspPatch).not.toHaveBeenCalled();
    });
  });

  describe('DELETE /:id', () => {
    it('removes the broadcast record of the deleted announcement', async () => {
      await request(createApp()).post('/api/announcements/ann-1/broadcast').send({ tenantIds: 'all' });

      const res = await request(createApp()).delete('/api/announcements/ann-1');

      expect(res.status).toBe(204);
      expect(records['ann-1']).toBeUndefined();
    });
  });
});
