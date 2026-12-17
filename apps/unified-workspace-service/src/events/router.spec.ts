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
const query = { occurredFrom: '2026-12-15T00:00:00.000Z', occurredTo: '2026-12-15T12:00:00.000Z' };
const body = { tenants: [{ id: T1.id }, { id: T2.id }], query, top: 25 };
const logged = (events: unknown[], next?: string) => ({ data: { 'event-service': { event: events }, page: { next } } });
const event = {
  timestamp: '2026-12-15T10:00:00.000Z',
  correlationId: 'submission-1',
  context: { namespace: 'form-service', name: 'form-submitted' },
  value: { payload: { email: 'pat@gov.ab.ca' } },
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
    { service: 'value-service', url: 'https://value.example', urn: 'urn:ads:platform:value-service' },
  ]);
  await loadDirectory('https://directory.example');
});

describe('POST /api/events/pages', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getServiceToken).mockResolvedValue('service-token');
    jest
      .mocked(adspGet)
      .mockImplementation((url) =>
        url === TENANTS_URL ? Promise.resolve({ results: [T1, T2] }) : Promise.reject(new Error(`unexpected ${url}`)),
      );
  });

  const post = (role: PlatformRole, recordAccess = jest.fn(), payload: object = body) =>
    request(createApp(signedInAs(role), recordAccess))
      .post('/api/events/pages')
      .send(payload);

  it("returns each tenant's page, stripped, read with the service account", async () => {
    jest
      .mocked(axios.get)
      .mockImplementation(async (url: string) => (readsTenant(url, T1) ? logged([event], 'MjU=') : logged([])));

    const res = await post('admin');

    expect(res.status).toBe(200);
    expect(res.body.pages).toEqual([
      {
        tenantId: T1.id,
        status: 'ok',
        next: 'MjU=',
        events: [
          {
            id: ':0',
            occurredAt: event.timestamp,
            namespace: 'form-service',
            name: 'form-submitted',
            correlationId: 'submission-1',
          },
        ],
      },
      { tenantId: T2.id, status: 'ok', events: [] },
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/pat@gov\.ab\.ca/);
    expect(
      jest
        .mocked(axios.get)
        .mock.calls.every(([, config]) => config?.headers?.Authorization === 'Bearer service-token'),
    ).toBe(true);
  });

  it('records one read per tenant read, including empty ones, and none for failed tenants', async () => {
    jest.mocked(axios.get).mockImplementation(async (url: string) => {
      if (readsTenant(url, T1)) return logged([event]);
      throw { response: { status: 500 } };
    });
    const recordAccess = jest.fn();

    const res = await post('admin', recordAccess);

    expect(res.body.pages[1]).toEqual({ tenantId: T2.id, status: 'error' });
    expect(recordAccess).toHaveBeenCalledTimes(1);
    expect(recordAccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), {
      tenantId: T1.id,
      page: 'event-logs',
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
        page: 'event-logs',
        status: 'failure',
      });
    },
  );

  it('records nothing for a refused request that names no known tenant', async () => {
    const recordAccess = jest.fn();

    const res = await post('operator', recordAccess, { ...body, tenants: [{ id: 'urn:unknown' }] });

    expect(res.status).toBe(403);
    expect(recordAccess).not.toHaveBeenCalled();
  });

  it('still refuses when the tenant lookup fails', async () => {
    jest.mocked(adspGet).mockRejectedValue(new Error('tenant-service down'));
    const recordAccess = jest.fn();

    const res = await post('operator', recordAccess);

    expect(res.status).toBe(403);
    expect(recordAccess).not.toHaveBeenCalled();
  });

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
