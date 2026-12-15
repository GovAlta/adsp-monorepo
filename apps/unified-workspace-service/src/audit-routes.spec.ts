import type { RequestHandler } from 'express';
import * as request from 'supertest';
import { adspGet } from './adsp/client';
import { loadDirectory } from './adsp/directory';
import { createApp } from './app';
import type { PlatformRole } from './access';
import { testUser } from './testing';

jest.mock('./adsp/client', () => ({
  ...jest.requireActual('./adsp/client'),
  getServiceToken: jest.fn().mockResolvedValue('service-token'),
  adspGet: jest.fn(),
}));

const T1 = { id: 'urn:ads:platform:tenant-service:v2:/tenants/t1', name: 'Tenant 1', realm: 'r1' };
const T2 = { id: 'urn:ads:platform:tenant-service:v2:/tenants/t2', name: 'Tenant 2', realm: 'r2' };
const TENANTS_URL = 'https://tenant.example/api/tenant/v2/tenants';

const signedInAs =
  (platformRole: PlatformRole): RequestHandler =>
  (req, _res, next) => {
    req.user = testUser({ platformRole });
    next();
  };

function tenantServiceReturns(...tenants: Array<typeof T1>) {
  jest
    .mocked(adspGet)
    .mockImplementation((url) =>
      url === TENANTS_URL ? Promise.resolve({ results: tenants }) : Promise.reject(new Error(`unexpected ${url}`)),
    );
}

beforeAll(async () => {
  jest.mocked(adspGet).mockResolvedValueOnce([
    {
      service: 'tenant-service:v2',
      url: 'https://tenant.example/api/tenant/v2',
      urn: 'urn:ads:platform:tenant-service:v2',
    },
    { service: 'audit-service:v1', url: 'https://audit.example/audit/v1', urn: 'urn:ads:platform:audit-service:v1' },
    { service: 'value-service', url: 'https://value.example', urn: 'urn:ads:platform:value-service' },
    {
      service: 'feedback-service:v1',
      url: 'https://feedback.example/feedback/v1',
      urn: 'urn:ads:platform:feedback-service:v1',
    },
  ]);
  await loadDirectory('https://directory.example');
});

beforeEach(() => {
  jest.clearAllMocks();
  tenantServiceReturns(T1, T2);
});

describe('denied reads of tenant data', () => {
  const deniedReads = [
    ['/api/audit?source=real&tenant=r1', 'audit-log'],
    ['/api/events?tenant=r1', 'event-logs'],
    ['/api/feedback?source=real&tenantRealm=r1', 'feedback'],
  ];

  it.each(deniedReads.flatMap(([path, page]) => [['none', path, page], ['operator', path, page]]))(
    'records a failure in the named tenant for a %s user on %s',
    async (role, path, page) => {
      const recordAccess = jest.fn();

      const res = await request(createApp(signedInAs(role as PlatformRole), recordAccess)).get(path);

      expect(res.status).toBe(403);
      expect(recordAccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), {
        tenantId: T1.id,
        page,
        status: 'failure',
      });
    },
  );

  it.each(['/api/events', '/api/events?tenant=unknown'])('records nothing for %s', async (path) => {
    const recordAccess = jest.fn();

    const res = await request(createApp(signedInAs('none'), recordAccess)).get(path);

    expect(res.status).toBe(403);
    expect(recordAccess).not.toHaveBeenCalled();
  });

  it('still answers 403 when the tenant lookup fails', async () => {
    jest.mocked(adspGet).mockRejectedValue(new Error('tenant-service down'));
    const recordAccess = jest.fn();

    const res = await request(createApp(signedInAs('none'), recordAccess)).get('/api/events?tenant=r1');

    expect(res.status).toBe(403);
    expect(recordAccess).not.toHaveBeenCalled();
  });
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('recorded reads of tenant data', () => {
  let fetchMock: jest.SpyInstance;
  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  it('records one Audit Log entry per tenant read, with its count, including empty ones', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(json({ results: url.includes(encodeURIComponent(T1.id)) ? [{ id: 'e1', actor: {} }] : [] })),
    );
    const recordAccess = jest.fn();

    await request(createApp(signedInAs('admin'), recordAccess)).get('/api/audit?source=real&tenant=all');

    expect(recordAccess).toHaveBeenCalledTimes(2);
    expect(recordAccess).toHaveBeenCalledWith(expect.anything(), {
      tenantId: T1.id,
      page: 'audit-log',
      status: 'success',
      recordCount: 1,
    });
    expect(recordAccess).toHaveBeenCalledWith(expect.anything(), {
      tenantId: T2.id,
      page: 'audit-log',
      status: 'success',
      recordCount: 0,
    });
  });

  it('does not record an Audit Log tenant whose read failed', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(url.includes(encodeURIComponent(T1.id)) ? json({}, 500) : json({ results: [] })),
    );
    const recordAccess = jest.fn();

    await request(createApp(signedInAs('admin'), recordAccess)).get('/api/audit?source=real&tenant=all');

    expect(recordAccess).toHaveBeenCalledTimes(1);
    expect(recordAccess).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tenantId: T2.id }));
  });

  it('records an Event Logs read in the chosen tenant', async () => {
    fetchMock.mockResolvedValue(json({ 'event-service': { event: [{ timestamp: '2026-12-11T00:00:00Z' }] } }));
    const recordAccess = jest.fn();

    const res = await request(createApp(signedInAs('admin'), recordAccess)).get('/api/events?tenant=r1');

    expect(res.status).toBe(200);
    expect(recordAccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), {
      tenantId: T1.id,
      page: 'event-logs',
      status: 'success',
      recordCount: 1,
    });
  });

  it('asks value-service for the chosen tenant by its tenant URN', async () => {
    fetchMock.mockResolvedValue(json({ 'event-service': { event: [] } }));

    await request(createApp(signedInAs('admin'), jest.fn())).get('/api/events?tenant=r1');

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(`tenantId=${encodeURIComponent(T1.id)}`),
      expect.anything(),
    );
  });

  it('does not record a failed Event Logs read', async () => {
    fetchMock.mockResolvedValue(json({ error: 'no' }, 403));
    const recordAccess = jest.fn();

    await request(createApp(signedInAs('admin'), recordAccess)).get('/api/events?tenant=r1');

    expect(recordAccess).not.toHaveBeenCalled();
  });
});

describe('GET /api/feedback for real data', () => {
  const FEEDBACK_URL = 'https://feedback.example/feedback/v1/feedback';

  it.each(['', '&tenantRealm=all'])('requires a tenant (query "%s")', async (query) => {
    const res = await request(createApp(signedInAs('admin'), jest.fn())).get(`/api/feedback?source=real${query}`);

    expect(res.status).toBe(400);
    expect(adspGet).not.toHaveBeenCalledWith(expect.stringContaining(FEEDBACK_URL), expect.anything());
  });

  it('answers 404 for an unknown tenant instead of reading every tenant', async () => {
    const res = await request(createApp(signedInAs('admin'), jest.fn())).get(
      '/api/feedback?source=real&tenantRealm=unknown',
    );

    expect(res.status).toBe(404);
    expect(adspGet).not.toHaveBeenCalledWith(expect.stringContaining(FEEDBACK_URL), expect.anything());
  });

  it("reads only the chosen tenant's feedback and records it", async () => {
    jest.mocked(adspGet).mockImplementation((url) =>
      url === TENANTS_URL
        ? Promise.resolve({ results: [T1, T2] })
        : Promise.resolve({
            feedback: [
              {
                timestamp: '2026-12-11T00:00:00Z',
                correlationId: 'c1',
                context: {
                  site: 'https://a.example',
                  view: '/',
                  includesComment: false,
                  includesTechnicalIssue: false,
                },
                value: { rating: 'good', ratingValue: 4, comment: '', technicalIssue: '' },
              },
            ],
          }),
    );
    const recordAccess = jest.fn();

    const res = await request(createApp(signedInAs('admin'), recordAccess)).get(
      '/api/feedback?source=real&tenantRealm=r1',
    );

    expect(res.status).toBe(200);
    expect(adspGet).toHaveBeenCalledWith(
      expect.stringContaining(`tenantId=${encodeURIComponent(T1.id)}`),
      'service-token',
    );
    expect(recordAccess).toHaveBeenCalledWith(expect.anything(), {
      tenantId: T1.id,
      page: 'feedback',
      status: 'success',
      recordCount: 1,
    });
  });
});
