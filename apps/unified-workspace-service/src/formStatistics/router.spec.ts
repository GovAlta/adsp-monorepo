import * as express from 'express';
import * as request from 'supertest';
import { adspGet } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { createFormStatisticsRouter } from './router';

jest.mock('../adsp/client', () => ({
  ...jest.requireActual('../adsp/client'),
  adspGet: jest.fn(),
  getServiceToken: jest.fn().mockResolvedValue('service-token'),
}));

const alpha = { id: 'urn:t:alpha', name: 'Alpha', realm: 'alpha-realm' };
const beta = { id: 'urn:t:beta', name: 'Beta', realm: 'beta-realm' };
const TENANTS_URL = 'https://tenant.example/v2/tenants';
const definitionsUrl = (tenantId: string, after?: string) =>
  `https://form.example/form/v1/definitions?tenantId=${encodeURIComponent(tenantId)}&top=100${after ? `&after=${after}` : ''}`;

const createApp = () => {
  const app = express();
  app.use('/api/form-statistics', createFormStatisticsRouter());
  return app;
};

describe('form statistics router', () => {
  beforeAll(async () => {
    jest.mocked(adspGet).mockResolvedValueOnce([
      { service: 'tenant-service:v2', url: 'https://tenant.example/v2', urn: 'urn:ads:platform:tenant-service:v2' },
      { service: 'form-service:v1', url: 'https://form.example/form/v1', urn: 'urn:ads:platform:form-service:v1' },
    ]);
    await loadDirectory('https://directory.example');
  });

  beforeEach(() => {
    jest.mocked(adspGet).mockReset();
  });

  const respondWith = (byUrl: Record<string, unknown>) =>
    jest.mocked(adspGet).mockImplementation((url) => {
      const body = byUrl[url];
      return body instanceof Error ? Promise.reject(body) : Promise.resolve(body);
    });

  const get = (tenantRealm?: string) =>
    request(createApp()).get(`/api/form-statistics${tenantRealm ? `?tenantRealm=${tenantRealm}` : ''}`);

  it('lists the definitions of the tenant with the tenant and submission count', async () => {
    respondWith({
      [TENANTS_URL]: { results: [alpha, beta] },
      [definitionsUrl(beta.id)]: {
        results: [
          {
            id: 'intake',
            name: 'Intake',
            description: 'Collects intake details.',
            created: '2026-11-18T16:20:00.000Z',
            submissionCount: 12,
            applicantRoles: ['form-applicant'],
          },
          { id: 'permit', name: 'Permit', submissionCount: 0 },
        ],
      },
    });

    const res = await get(beta.realm);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      definitions: [
        {
          id: 'intake',
          name: 'Intake',
          description: 'Collects intake details.',
          tenantName: 'Beta',
          tenantRealm: 'beta-realm',
          submissionCount: 12,
          lastUpdated: '2026-11-18T16:20:00.000Z',
          access: 'signed-in',
          applicantRoles: ['form-applicant'],
        },
        {
          id: 'permit',
          name: 'Permit',
          description: '',
          tenantName: 'Beta',
          tenantRealm: 'beta-realm',
          submissionCount: 0,
          lastUpdated: null,
          access: 'signed-in',
          applicantRoles: [],
        },
      ],
    });
  });

  it.each([
    ['anonymous', { anonymousApply: true }],
    ['anonymous', { anonymousApply: true, registration: { enabled: true } }],
    ['restricted', { registration: { enabled: true } }],
    ['signed-in', { registration: { enabled: false } }],
    ['signed-in', {}],
  ])('reports a %s form for %j', async (access, settings) => {
    respondWith({
      [TENANTS_URL]: { results: [alpha] },
      [definitionsUrl(alpha.id)]: { results: [{ id: 'intake', name: 'Intake', ...settings }] },
    });

    const res = await get(alpha.realm);

    expect(res.body.definitions[0].access).toBe(access);
  });

  it('reads only the requested tenant, with the service token, and never forms or submissions', async () => {
    respondWith({
      [TENANTS_URL]: { results: [alpha, beta] },
      [definitionsUrl(alpha.id)]: { results: [] },
    });

    await get(alpha.realm);

    const urls = jest.mocked(adspGet).mock.calls.map(([url]) => String(url));
    expect(urls).toEqual([TENANTS_URL, definitionsUrl(alpha.id)]);
    expect(jest.mocked(adspGet).mock.calls.every(([, token]) => token === 'service-token')).toBe(true);
  });

  it('reads every page of a tenant with many definitions, allowing each page 30 seconds', async () => {
    respondWith({
      [TENANTS_URL]: { results: [alpha] },
      [definitionsUrl(alpha.id)]: { results: [{ id: 'a', name: 'A', submissionCount: 1 }], page: { next: 'MTAw' } },
      [definitionsUrl(alpha.id, 'MTAw')]: { results: [{ id: 'b', name: 'B', submissionCount: 2 }], page: {} },
    });

    const res = await get(alpha.realm);

    expect(res.body.definitions.map((d: { id: string }) => d.id)).toEqual(['a', 'b']);
    expect(adspGet).toHaveBeenCalledWith(definitionsUrl(alpha.id, 'MTAw'), 'service-token', 30_000);
  });

  it('falls back to the definition ID for a definition without a name', async () => {
    respondWith({
      [TENANTS_URL]: { results: [alpha] },
      [definitionsUrl(alpha.id)]: { results: [{ id: 'intake', submissionCount: 1 }] },
    });

    const res = await get(alpha.realm);

    expect(res.body.definitions[0].name).toBe('intake');
  });

  it('leaves the submission count unknown when form-service does not return one', async () => {
    respondWith({
      [TENANTS_URL]: { results: [alpha] },
      [definitionsUrl(alpha.id)]: { results: [{ id: 'intake', name: 'Intake' }] },
    });

    const res = await get(alpha.realm);

    expect(res.body.definitions[0].submissionCount).toBeNull();
  });

  it('responds 400 without a tenant', async () => {
    const res = await get();

    expect(res.status).toBe(400);
    expect(adspGet).not.toHaveBeenCalled();
  });

  it('responds 404 for a tenant that does not exist', async () => {
    respondWith({ [TENANTS_URL]: { results: [alpha] } });

    const res = await get('unknown-realm');

    expect(res.status).toBe(404);
    expect(jest.mocked(adspGet).mock.calls.map(([url]) => String(url))).toEqual([TENANTS_URL]);
  });

  it('responds 502 when the definitions of the tenant cannot be read', async () => {
    respondWith({
      [TENANTS_URL]: { results: [alpha] },
      [definitionsUrl(alpha.id)]: new Error('HTTP 403'),
    });

    const res = await get(alpha.realm);

    expect(res.status).toBe(502);
    expect(res.body.error).toBe('Failed to fetch form definitions');
  });

  it('responds 502 when a later page cannot be read', async () => {
    respondWith({
      [TENANTS_URL]: { results: [alpha] },
      [definitionsUrl(alpha.id)]: { results: [{ id: 'a', name: 'A' }], page: { next: 'MTAw' } },
      [definitionsUrl(alpha.id, 'MTAw')]: new Error('HTTP 502'),
    });

    const res = await get(alpha.realm);

    expect(res.status).toBe(502);
    expect(res.body.definitions).toBeUndefined();
  });
});
