import axios from 'axios';
import type { RequestHandler } from 'express';
import * as request from 'supertest';
import type { PlatformRole } from '../access';
import { adspGet, getServiceToken } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { createApp } from '../app';
import { testUser } from '../testing';

jest.mock('axios');
jest.mock('../adsp/client', () => ({
  ...jest.requireActual('../adsp/client'),
  getServiceToken: jest.fn(),
  adspGet: jest.fn(),
}));

const T1 = { id: 'urn:ads:platform:tenant-service:v2:/tenants/t1', name: 'Tenant 1', realm: 'r1' };
const T2 = { id: 'urn:ads:platform:tenant-service:v2:/tenants/t2', name: 'Tenant 2', realm: 'r2' };
const TENANTS_URL = 'https://tenant.example/api/tenant/v2/tenants';
const SITES_URL = `https://configuration.example/configuration/v2/configuration/platform/feedback-service/latest?tenantId=${encodeURIComponent(T1.id)}`;
const query = { occurredFrom: '2026-12-09T00:00:00.000Z', occurredTo: '2026-12-16T00:00:00.000Z' };
const body = { tenants: [{ id: T1.id }, { id: T2.id }], query, top: 25 };
const stored = (feedback: unknown[], next?: string) => ({ data: { feedback, page: { next } } });
const entry = {
  timestamp: '2026-12-15T10:00:00.000Z',
  correlationId: 'application-42',
  context: { site: 'https://a.example', view: '/apply', digest: 'sha-1' },
  value: { rating: 'good', ratingValue: 4, comment: 'Clear form', technicalIssue: '' },
};
const readsTenant = (url: string, tenant: { id: string }) => new URL(url).searchParams.get('tenantId') === tenant.id;

const signedInAs =
  (platformRole: PlatformRole): RequestHandler =>
  (req, _res, next) => {
    req.user = testUser({ platformRole });
    next();
  };

beforeAll(async () => {
  jest.mocked(adspGet).mockResolvedValueOnce([
    {
      service: 'tenant-service:v2',
      url: 'https://tenant.example/api/tenant/v2',
      urn: 'urn:ads:platform:tenant-service:v2',
    },
    {
      service: 'feedback-service:v1',
      url: 'https://feedback.example/feedback/v1',
      urn: 'urn:ads:platform:feedback-service:v1',
    },
    {
      service: 'configuration-service:v2',
      url: 'https://configuration.example/configuration/v2',
      urn: 'urn:ads:platform:configuration-service:v2',
    },
  ]);
  await loadDirectory('https://directory.example');
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getServiceToken).mockResolvedValue('service-token');
  jest
    .mocked(adspGet)
    .mockImplementation((url) =>
      url === TENANTS_URL ? Promise.resolve({ results: [T1, T2] }) : Promise.reject(new Error(`unexpected ${url}`)),
    );
});

describe('POST /api/feedback/pages', () => {
  const post = (role: PlatformRole, recordAccess = jest.fn(), payload: object = body) =>
    request(createApp(signedInAs(role), recordAccess))
      .post('/api/feedback/pages')
      .send(payload);

  it("returns each tenant's page, stripped, read with the service account", async () => {
    jest
      .mocked(axios.get)
      .mockImplementation(async (url: string) => (readsTenant(url, T1) ? stored([entry], 'MjU=') : stored([])));

    const res = await post('admin');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.pages).toEqual([
      {
        tenantId: T1.id,
        status: 'ok',
        next: 'MjU=',
        feedback: [
          {
            id: ':0',
            occurredAt: entry.timestamp,
            site: 'https://a.example',
            view: '/apply',
            rating: 'good',
            ratingValue: 4,
            comment: 'Clear form',
            technicalIssue: '',
          },
        ],
      },
      { tenantId: T2.id, status: 'ok', feedback: [] },
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/application-42|sha-1/);
    expect(
      jest
        .mocked(axios.get)
        .mock.calls.every(([, config]) => config?.headers?.Authorization === 'Bearer service-token'),
    ).toBe(true);
  });

  it('records one read per tenant read, including empty ones, and none for failed tenants', async () => {
    jest.mocked(axios.get).mockImplementation(async (url: string) => {
      if (readsTenant(url, T1)) return stored([entry]);
      throw { response: { status: 500 } };
    });
    const recordAccess = jest.fn();

    const res = await post('admin', recordAccess);

    expect(res.body.pages[1]).toEqual({ tenantId: T2.id, status: 'error' });
    expect(recordAccess).toHaveBeenCalledTimes(1);
    expect(recordAccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), {
      tenantId: T1.id,
      page: 'feedback',
      status: 'success',
      recordCount: 1,
    });
  });

  it.each(['operator', 'none'] as const)(
    'refuses a %s and records the attempt in the first named tenant',
    async (role) => {
      const recordAccess = jest.fn();

      const res = await post(role, recordAccess);

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('Platform admin role required.');
      expect(axios.get).not.toHaveBeenCalled();
      expect(recordAccess).toHaveBeenCalledTimes(1);
      expect(recordAccess).toHaveBeenCalledWith(expect.anything(), {
        tenantId: T1.id,
        page: 'feedback',
        status: 'failure',
      });
    },
  );

  it('rejects an invalid request without reading anything', async () => {
    const res = await post('admin', jest.fn(), { ...body, top: 500 });

    expect(res.status).toBe(400);
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('answers 502 when the service account token is unavailable', async () => {
    jest.mocked(getServiceToken).mockRejectedValue(new Error('keycloak down'));

    const res = await post('admin');

    expect(res.status).toBe(502);
    expect(axios.get).not.toHaveBeenCalled();
  });
});

describe('GET /api/feedback/sites', () => {
  const get = (role: PlatformRole, path = `/api/feedback/sites?tenantId=${encodeURIComponent(T1.id)}`) =>
    request(createApp(signedInAs(role), jest.fn())).get(path);

  it("lists a tenant's sites for a platform admin, read with the service account", async () => {
    jest.mocked(axios.get).mockResolvedValue({
      data: {
        sites: [
          { url: 'https://b.example', views: [{ path: '/' }] },
          { url: 'https://a.example', allowAnonymous: true },
        ],
      },
    });

    const res = await get('admin');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sites: ['https://a.example', 'https://b.example'] });
    const [url, config] = jest.mocked(axios.get).mock.calls[0];
    expect([url, config?.headers?.Authorization]).toEqual([SITES_URL, 'Bearer service-token']);
  });

  it('refuses a platform operator', async () => {
    const res = await get('operator');

    expect(res.status).toBe(403);
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('needs a tenant', async () => {
    const res = await get('admin', '/api/feedback/sites');

    expect(res.status).toBe(400);
  });

  it('answers 502 when the configuration cannot be read', async () => {
    jest.mocked(axios.get).mockRejectedValue({ response: { status: 500 } });

    const res = await get('admin');

    expect(res.status).toBe(502);
  });
});
