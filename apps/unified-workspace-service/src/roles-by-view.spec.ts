import type { RequestHandler } from 'express';
import * as request from 'supertest';
import type { PlatformRole } from './access';
import { adspGet } from './adsp/client';
import { loadDirectory } from './adsp/directory';
import { createApp } from './app';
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
  jest
    .mocked(adspGet)
    .mockImplementation((url) =>
      Promise.resolve(url === TENANTS_URL ? { results: [T1, T2] } : { results: [], feedback: [] }),
    );
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ results: [], 'event-service': { event: [] } }),
    text: async () => '',
  });
});

const get = (role: PlatformRole, path: string) => request(createApp(signedInAs(role), jest.fn())).get(path);

describe('cross-tenant reads', () => {
  it.each([
    '/api/audit?source=real&tenant=all',
    '/api/events/tenants',
    '/api/events?tenant=r1',
    '/api/feedback/tenants',
    '/api/feedback?source=real&tenantRealm=r1',
    '/api/forms',
  ])('refuses a platform operator on %s', async (path) => {
    const res = await get('operator', path);

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Platform admin role required.');
  });

  it('gives an admin every tenant on the Audit Log', async () => {
    const res = await get('admin', '/api/audit?source=real&tenant=all');

    expect(res.body.tenants.map((t: { realm: string }) => t.realm)).toEqual(['r1', 'r2']);
  });

  it('gives an admin every tenant to choose from on Event Logs and Feedback', async () => {
    const events = await get('admin', '/api/events/tenants');
    const feedback = await get('admin', '/api/feedback/tenants');

    expect(events.body.tenants.map((t: { realm: string }) => t.realm)).toEqual(['r1', 'r2']);
    expect(feedback.body.tenants.map((t: { realm: string }) => t.realm)).toEqual(['r1', 'r2']);
  });

  it('reads the forms of every tenant for an admin', async () => {
    await get('admin', '/api/forms');

    const formCalls = jest.mocked(adspGet).mock.calls.filter(([url]) => String(url).includes('/forms?'));
    expect(formCalls).toHaveLength(2);
  });
});
