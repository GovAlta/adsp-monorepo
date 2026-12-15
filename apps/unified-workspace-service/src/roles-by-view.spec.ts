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
const MEMBERSHIPS_URL = 'https://tenant.example/api/tenant/v2/memberships';

const signedInAs =
  (platformRole: PlatformRole): RequestHandler =>
  (req, _res, next) => {
    req.user = testUser({ platformRole });
    next();
  };

function readerIn(realm: string, role: string) {
  return { ...(realm === 'r1' ? T1 : T2), roles: [`urn:ads:platform:${role}`] };
}

function tenantServiceReturns(memberships: unknown[]) {
  jest.mocked(adspGet).mockImplementation((url) => {
    if (url === TENANTS_URL) return Promise.resolve({ results: [T1, T2] });
    if (url === MEMBERSHIPS_URL) return Promise.resolve({ results: memberships });
    return Promise.resolve({ results: [], feedback: [] });
  });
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
    { service: 'form-service:v1', url: 'https://form.example/form/v1', urn: 'urn:ads:platform:form-service:v1' },
  ]);
  await loadDirectory('https://directory.example');
});

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ results: [], 'event-service': { event: [] } }),
    text: async () => '',
  });
});

const get = (role: PlatformRole, path: string) => request(createApp(signedInAs(role), jest.fn())).get(path);

describe('Audit Log by role', () => {
  const path = '/api/audit?source=real&tenant=all';

  it('gives an admin every tenant', async () => {
    tenantServiceReturns([]);

    const res = await get('admin', path);

    expect(res.body.tenants.map((t: { realm: string }) => t.realm)).toEqual(['r1', 'r2']);
  });

  it('gives an operator only the tenants where they have audit-reader', async () => {
    tenantServiceReturns([readerIn('r1', 'audit-service:audit-reader'), readerIn('r2', 'form-service:form-admin')]);

    const res = await get('operator', path);

    expect(res.body.tenants.map((t: { realm: string }) => t.realm)).toEqual(['r1']);
  });

  it('refuses an operator with no audit-reader role, naming the role', async () => {
    tenantServiceReturns([]);

    const res = await get('operator', path);

    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ role: 'audit-reader' });
  });
});

describe('Event Logs by role', () => {
  it('reads any tenant for an admin', async () => {
    tenantServiceReturns([]);

    const res = await get('admin', '/api/events?tenant=r2');

    expect(res.status).toBe(200);
  });

  it('reads only a tenant where an operator has value-reader', async () => {
    tenantServiceReturns([readerIn('r1', 'value-service:value-reader')]);

    const own = await get('operator', '/api/events?tenant=r1');
    const other = await get('operator', '/api/events?tenant=r2');

    expect(own.status).toBe(200);
    expect(other.status).toBe(403);
    expect(other.body).toMatchObject({ role: 'value-reader' });
  });

  it('lists only the tenants an operator can read', async () => {
    tenantServiceReturns([readerIn('r1', 'value-service:value-reader')]);

    const res = await get('operator', '/api/events/tenants');

    expect(res.body.tenants.map((t: { realm: string }) => t.realm)).toEqual(['r1']);
  });
});

describe('Feedback by role', () => {
  it('reads only a tenant where an operator has feedback-reader', async () => {
    tenantServiceReturns([readerIn('r1', 'feedback-service:feedback-reader')]);

    const own = await get('operator', '/api/feedback?source=real&tenantRealm=r1');
    const other = await get('operator', '/api/feedback?source=real&tenantRealm=r2');

    expect(own.status).toBe(200);
    expect(other.status).toBe(403);
    expect(other.body).toMatchObject({ role: 'feedback-reader' });
  });

  it('lists only the tenants an operator can read', async () => {
    tenantServiceReturns([readerIn('r2', 'feedback-service:feedback-reader')]);

    const res = await get('operator', '/api/feedback/tenants');

    expect(res.body.tenants.map((t: { realm: string }) => t.realm)).toEqual(['r2']);
  });

  it('lists every tenant for an admin', async () => {
    tenantServiceReturns([]);

    const res = await get('admin', '/api/feedback/tenants');

    expect(res.body.tenants).toHaveLength(2);
  });
});

describe('Form Admin by role', () => {
  it('refuses an operator with no form-admin role, naming the role', async () => {
    tenantServiceReturns([]);

    const res = await get('operator', '/api/forms');

    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ role: 'form-admin' });
  });

  it('reads only the tenants where an operator has form-admin', async () => {
    tenantServiceReturns([readerIn('r1', 'form-service:form-admin')]);

    await get('operator', '/api/forms');

    const formCalls = jest.mocked(adspGet).mock.calls.filter(([url]) => String(url).includes('/forms?'));
    expect(formCalls).toHaveLength(1);
    expect(String(formCalls[0][0])).toContain(encodeURIComponent(T1.id));
  });

  it('reads every tenant for an admin', async () => {
    tenantServiceReturns([]);

    await get('admin', '/api/forms');

    const formCalls = jest.mocked(adspGet).mock.calls.filter(([url]) => String(url).includes('/forms?'));
    expect(formCalls).toHaveLength(2);
  });
});
