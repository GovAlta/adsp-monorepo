import type { RequestHandler } from 'express';
import * as request from 'supertest';
import type { PlatformRole } from '../access';
import { adspGet, getServiceToken } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { getMemberships } from '../adsp/memberships';
import { createApp } from '../app';
import { testUser } from '../testing';

jest.mock('../adsp/client', () => ({
  ...jest.requireActual('../adsp/client'),
  getServiceToken: jest.fn(),
  adspGet: jest.fn(),
}));
jest.mock('../adsp/memberships');

const T1 = { id: 'urn:ads:platform:tenant-service:v2:/tenants/t1', name: 'Tenant 1', realm: 'r1' };
const T2 = { id: 'urn:ads:platform:tenant-service:v2:/tenants/t2', name: 'Tenant 2', realm: 'r2' };
const TENANTS_URL = 'https://tenant.example/api/tenant/v2/tenants';
const READER = 'urn:ads:platform:feedback-service:feedback-reader';
const body = {
  tenantId: T1.id,
  occurredFrom: '2026-12-09T00:00:00.000Z',
  occurredTo: '2026-12-16T00:00:00.000Z',
  sites: ['https://a.example'],
  status: 'success',
  recordCount: 3,
};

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
  jest.mocked(getMemberships).mockResolvedValue([{ ...T1, roles: [READER] }] as never);
});

describe('POST /api/feedback-exports', () => {
  const post = (role: PlatformRole, recordAccess = jest.fn(), payload: object = body) =>
    request(createApp(signedInAs(role), recordAccess))
      .post('/api/feedback-exports')
      .send(payload);

  it('records the export of a member with the feedback reader role', async () => {
    const recordAccess = jest.fn();

    const res = await post('none', recordAccess);

    expect(res.status).toBe(204);
    expect(recordAccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), {
      tenantId: T1.id,
      page: 'feedback',
      status: 'success',
      recordCount: 3,
      export: { occurredFrom: body.occurredFrom, occurredTo: body.occurredTo, sites: body.sites },
    });
  });

  it('records the export of a platform admin in any tenant', async () => {
    const recordAccess = jest.fn();

    const res = await post('admin', recordAccess, { ...body, tenantId: T2.id });

    expect(res.status).toBe(204);
    expect(recordAccess).toHaveBeenCalledTimes(1);
  });

  it('records a failed export', async () => {
    const recordAccess = jest.fn();

    await post('none', recordAccess, { ...body, status: 'failure', recordCount: undefined });

    expect(recordAccess).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'failure' }));
  });

  it('refuses a tenant the user has no feedback reader role in, and records nothing', async () => {
    const recordAccess = jest.fn();

    const res = await post('none', recordAccess, { ...body, tenantId: T2.id });

    expect(res.status).toBe(403);
    expect(res.body.role).toBe('feedback-reader');
    expect(recordAccess).not.toHaveBeenCalled();
  });

  it('answers 404 for a tenant that does not exist', async () => {
    const recordAccess = jest.fn();

    const res = await post('admin', recordAccess, { ...body, tenantId: 'urn:unknown' });

    expect(res.status).toBe(404);
    expect(recordAccess).not.toHaveBeenCalled();
  });

  it('rejects an invalid request', async () => {
    const res = await post('none', jest.fn(), { ...body, status: 'pending' });

    expect(res.status).toBe(400);
  });

  it('answers 502 when the tenant cannot be looked up', async () => {
    jest.mocked(getServiceToken).mockRejectedValue(new Error('keycloak down'));
    const recordAccess = jest.fn();

    const res = await post('none', recordAccess);

    expect(res.status).toBe(502);
    expect(recordAccess).not.toHaveBeenCalled();
  });
});
