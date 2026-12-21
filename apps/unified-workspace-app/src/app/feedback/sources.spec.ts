import { apiFetch, tenantFetch } from '../tokenHandler';
import { adminFeedbackSource, readFeedbackSites, tenantTokenFeedbackSource } from './sources';

jest.mock('../tokenHandler');

const query = { occurredFrom: '2026-12-09T00:00:00.000Z', occurredTo: '2026-12-16T00:00:00.000Z' };
const tenant = (n: number) => ({ id: `urn:t${n}`, name: `Tenant ${n}` });
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const failed = (status: number) => ({ ok: false, status, json: async () => ({}) }) as Response;
const storedEntry = {
  timestamp: '2026-12-15T10:00:00.000Z',
  correlationId: 'application-42',
  context: {
    site: 'https://a.example',
    view: '/apply',
    digest: 'sha-1',
    includesComment: true,
    includesTechnicalIssue: false,
  },
  value: { rating: 'good', ratingValue: 4, comment: 'Clear form', technicalIssue: '' },
};
const shown = {
  occurredAt: '2026-12-15T10:00:00.000Z',
  site: 'https://a.example',
  view: '/apply',
  rating: 'good',
  ratingValue: 4,
  comment: 'Clear form',
  technicalIssue: '',
};

describe('tenantTokenFeedbackSource', () => {
  beforeEach(() => jest.resetAllMocks());

  it("reads each tenant's feedback with its own token and keeps only the shown fields", async () => {
    const signal = new AbortController().signal;
    jest.mocked(tenantFetch).mockResolvedValue(ok({ feedback: [storedEntry], page: { next: 'NTA=' } }));

    const pages = await tenantTokenFeedbackSource(
      [{ tenant: tenant(1), after: 'MjU=' }],
      { ...query, site: 'https://a.example' },
      25,
      signal,
    );

    const [tenantId, target, path, init] = jest.mocked(tenantFetch).mock.calls[0];
    const url = new URL(path, 'https://w.example');
    expect([tenantId, target, url.pathname]).toEqual(['urn:t1', 'feedback-service', '/feedback/v1/feedback']);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      start: query.occurredFrom,
      end: query.occurredTo,
      site: 'https://a.example',
      top: '25',
      after: 'MjU=',
    });
    expect(init?.signal).toBe(signal);
    expect(pages).toEqual([
      { tenantId: 'urn:t1', status: 'ok', next: 'NTA=', rows: [{ id: 'MjU=:0', tenantId: 'urn:t1', ...shown }] },
    ]);
  });

  it('reports a refused or unreachable tenant as an error', async () => {
    jest.mocked(tenantFetch).mockResolvedValueOnce(failed(401)).mockRejectedValueOnce(new Error('offline'));

    const pages = await tenantTokenFeedbackSource([{ tenant: tenant(1) }, { tenant: tenant(2) }], query, 25);

    expect(pages).toEqual([
      { tenantId: 'urn:t1', status: 'error' },
      { tenantId: 'urn:t2', status: 'error' },
    ]);
  });

  it('reads at most 4 tenants at once', async () => {
    let running = 0;
    let most = 0;
    jest.mocked(tenantFetch).mockImplementation(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      return ok({ feedback: [], page: {} });
    });

    await tenantTokenFeedbackSource(
      Array.from({ length: 12 }, (_, i) => ({ tenant: tenant(i) })),
      query,
      25,
    );

    expect(most).toBe(4);
  });
});

describe('adminFeedbackSource', () => {
  beforeEach(() => jest.resetAllMocks());

  it('asks the workspace service for every tenant in one request', async () => {
    jest.mocked(apiFetch).mockResolvedValue(
      ok({
        pages: [
          { tenantId: 'urn:t1', status: 'ok', feedback: [{ id: ':0', ...shown }], next: 'MjU=' },
          { tenantId: 'urn:t2', status: 'error' },
        ],
      }),
    );

    const pages = await adminFeedbackSource([{ tenant: tenant(1), after: 'c1' }, { tenant: tenant(2) }], query, 25);

    const [url, init] = jest.mocked(apiFetch).mock.calls[0];
    expect(url).toBe('/api/feedback/pages');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      tenants: [{ id: 'urn:t1', after: 'c1' }, { id: 'urn:t2' }],
      query,
      top: 25,
    });
    expect(pages).toEqual([
      { tenantId: 'urn:t1', status: 'ok', next: 'MjU=', rows: [{ id: ':0', tenantId: 'urn:t1', ...shown }] },
      { tenantId: 'urn:t2', status: 'error' },
    ]);
  });

  it('splits more than 100 tenants across requests', async () => {
    jest.mocked(apiFetch).mockImplementation(async (_url, init) =>
      ok({
        pages: JSON.parse(String(init?.body)).tenants.map(({ id }: { id: string }) => ({
          tenantId: id,
          status: 'ok',
          feedback: [],
        })),
      }),
    );

    const pages = await adminFeedbackSource(
      Array.from({ length: 150 }, (_, i) => ({ tenant: tenant(i) })),
      query,
      25,
    );

    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(jest.mocked(apiFetch).mock.calls[0][1]?.body)).tenants).toHaveLength(100);
    expect(pages).toHaveLength(150);
  });

  it('marks every tenant in a refused request as an error', async () => {
    jest.mocked(apiFetch).mockResolvedValue(failed(403));

    const pages = await adminFeedbackSource([{ tenant: tenant(1) }, { tenant: tenant(2) }], query, 25);

    expect(pages).toEqual([
      { tenantId: 'urn:t1', status: 'error' },
      { tenantId: 'urn:t2', status: 'error' },
    ]);
  });
});

describe('readFeedbackSites', () => {
  beforeEach(() => jest.resetAllMocks());

  it("reads a tenant's sites with its own token", async () => {
    jest.mocked(tenantFetch).mockResolvedValue(ok(['https://b.example', 'https://a.example']));

    await expect(readFeedbackSites('urn:t1', false)).resolves.toEqual(['https://a.example', 'https://b.example']);
    expect(tenantFetch).toHaveBeenCalledWith('urn:t1', 'feedback-service', '/feedback/v1/sites');
  });

  it('reads them through the workspace service for a platform admin', async () => {
    jest.mocked(apiFetch).mockResolvedValue(ok({ sites: ['https://a.example'] }));

    await expect(readFeedbackSites('urn:t1', true)).resolves.toEqual(['https://a.example']);
    expect(apiFetch).toHaveBeenCalledWith(`/api/feedback/sites?tenantId=${encodeURIComponent('urn:t1')}`);
  });

  it('offers no sites when they cannot be read', async () => {
    jest.mocked(tenantFetch).mockResolvedValue(failed(500));

    await expect(readFeedbackSites('urn:t1', false)).resolves.toEqual([]);
  });
});
