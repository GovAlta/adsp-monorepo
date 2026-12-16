import axios from 'axios';
import type { RequestHandler } from 'express';
import * as request from 'supertest';
import { adspGet, getServiceToken } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { createApp } from '../app';
import type { PlatformRole } from '../session/router';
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
const ok = (data: unknown) => Promise.resolve({ data });
const failed = (status: number) => Promise.reject(Object.assign(new Error(`HTTP ${status}`), { response: { status } }));
const event = (id: string) => ({
  id,
  occurredAt: '2026-12-15T10:00:00.000Z',
  namespace: 'form-service',
  action: 'form-submitted',
  status: 'success',
  severity: 'info',
  category: 'runtime',
  actor: { type: 'user', name: 'Pat', email: 'pat@gov.ab.ca', id: 'u1' },
});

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
    { service: 'audit-service:v1', url: 'https://audit.example/audit/v1', urn: 'urn:ads:platform:audit-service:v1' },
  ]);
  await loadDirectory('https://directory.example');
});

describe('POST /api/audit/pages', () => {
  const auditGet = jest.mocked(axios.get);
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
      .post('/api/audit/pages')
      .send(payload);

  it("returns each tenant's page, stripped, with its cursor", async () => {
    auditGet.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes(encodeURIComponent(T1.id))
          ? ok({ results: [event('e1')], page: { next: 'c2' } })
          : ok({ results: [] }),
      ),
    );

    const res = await post('admin');

    expect(res.status).toBe(200);
    expect(res.body.pages).toEqual([
      {
        tenantId: T1.id,
        status: 'ok',
        next: 'c2',
        events: [expect.objectContaining({ id: 'e1', actor: 'Pat' })],
      },
      { tenantId: T2.id, status: 'ok', events: [] },
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/pat@gov\.ab\.ca|"name"|"email"|"u1"/);
  });

  it('records one read per tenant read, and none for failed tenants', async () => {
    auditGet.mockImplementation((url: string) =>
      Promise.resolve(url.includes(encodeURIComponent(T1.id)) ? ok({ results: [event('e1')] }) : failed(500)),
    );
    const recordAccess = jest.fn();

    const res = await post('admin', recordAccess);

    expect(res.body.pages[1]).toEqual({ tenantId: T2.id, status: 'error' });
    expect(recordAccess).toHaveBeenCalledTimes(1);
    expect(recordAccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), {
      tenantId: T1.id,
      page: 'audit-log',
      status: 'success',
      recordCount: 1,
    });
  });

  it('records an empty read with a count of zero', async () => {
    auditGet.mockImplementation(() => Promise.resolve(ok({ results: [] })));
    const recordAccess = jest.fn();

    await post('admin', recordAccess);

    expect(recordAccess).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ recordCount: 0 }));
    expect(recordAccess).toHaveBeenCalledTimes(2);
  });

  it.each(['operator', 'none'] as const)(
    'refuses a %s and records the attempt once, in the first named tenant',
    async (role) => {
      const recordAccess = jest.fn();

      const res = await post(role, recordAccess);

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('Platform admin role required.');
      expect(auditGet).not.toHaveBeenCalled();
      expect(recordAccess).toHaveBeenCalledTimes(1);
      expect(recordAccess).toHaveBeenCalledWith(expect.anything(), {
        tenantId: T1.id,
        page: 'audit-log',
        status: 'failure',
      });
    },
  );

  it('records nothing for a refused request whose first tenant is unknown', async () => {
    const recordAccess = jest.fn();

    const res = await post('operator', recordAccess, { ...body, tenants: [{ id: 'urn:unknown' }, { id: T1.id }] });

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
    expect(auditGet).not.toHaveBeenCalled();
  });

  it('answers 502 when the service account token is unavailable', async () => {
    jest.mocked(getServiceToken).mockRejectedValue(new Error('keycloak down'));

    const res = await post('admin');

    expect(res.status).toBe(502);
  });
});

describe('GET /api/audit/actions', () => {
  const auditGet = jest.mocked(axios.get);
  const catalog = [
    { application: 'form-service', core: true, actions: [{ name: 'form-submitted', description: 'x' }] },
    { application: 'my-app', core: false, actions: [{ name: 'case-opened' }, { name: 'case-closed' }] },
  ];
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getServiceToken).mockResolvedValue('service-token');
  });

  const get = (role: PlatformRole, path = '/api/audit/actions') =>
    request(createApp(signedInAs(role), jest.fn())).get(path);

  it("lists the core services' actions by name", async () => {
    auditGet.mockResolvedValue({ data: catalog });

    const res = await get('admin');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      services: [
        { namespace: 'form-service', actions: ['form-submitted'] },
        { namespace: 'my-app', actions: ['case-closed', 'case-opened'] },
      ],
    });
    expect(auditGet).toHaveBeenCalledWith('https://audit.example/audit/v1/actions', {
      headers: expect.objectContaining({ Authorization: 'Bearer service-token' }),
      timeout: 10_000,
    });
  });

  it("includes one tenant's own services when a tenant is named", async () => {
    auditGet.mockResolvedValue({ data: catalog });

    await get('admin', `/api/audit/actions?tenantId=${encodeURIComponent(T1.id)}`);

    expect(auditGet.mock.calls[0][0]).toBe(
      `https://audit.example/audit/v1/actions?tenantId=${encodeURIComponent(T1.id)}`,
    );
  });

  it.each(['operator', 'none'] as const)('refuses a %s', async (role) => {
    const res = await get(role);

    expect(res.status).toBe(403);
    expect(auditGet).not.toHaveBeenCalled();
  });

  it('answers 502 when audit-service fails', async () => {
    auditGet.mockRejectedValue(new Error('HTTP 503'));

    const res = await get('admin');

    expect(res.status).toBe(502);
  });
});
