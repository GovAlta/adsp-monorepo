import { apiFetch, tenantFetch } from '../tokenHandler';
import { adminEventSource, tenantTokenEventSource } from './sources';

jest.mock('../tokenHandler');

const query = { occurredFrom: '2026-12-15T00:00:00.000Z', occurredTo: '2026-12-15T12:00:00.000Z' };
const tenant = (n: number) => ({ id: `urn:t${n}`, name: `Tenant ${n}` });
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const failed = (status: number) => ({ ok: false, status, json: async () => ({}) }) as Response;
const storedEvent = {
  timestamp: '2026-12-15T10:00:00.000Z',
  correlationId: 'submission-1',
  context: { namespace: 'form-service', name: 'form-submitted', trace: '00-abc' },
  value: { payload: { email: 'pat@gov.ab.ca' } },
};

describe('tenantTokenEventSource', () => {
  beforeEach(() => jest.resetAllMocks());

  it("reads each tenant's event log with its own token and keeps only the shown fields", async () => {
    const signal = new AbortController().signal;
    jest
      .mocked(tenantFetch)
      .mockResolvedValue(ok({ 'event-service': { event: [storedEvent] }, page: { next: 'NTA=' } }));

    const pages = await tenantTokenEventSource(
      [{ tenant: tenant(1), after: 'MjU=' }],
      { ...query, namespace: 'form-service', name: 'form-submitted', correlationId: 'submission-1' },
      25,
      signal,
    );

    const [tenantId, target, path, init] = jest.mocked(tenantFetch).mock.calls[0];
    const url = new URL(path, 'https://w.example');
    expect([tenantId, target, url.pathname]).toEqual([
      'urn:t1',
      'value-service',
      '/value/v1/event-service/values/event',
    ]);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      timestampMin: query.occurredFrom,
      timestampMax: query.occurredTo,
      top: '25',
      context: '{"namespace":"form-service","name":"form-submitted"}',
      correlationId: 'submission-1',
      after: 'MjU=',
    });
    expect(init?.signal).toBe(signal);
    expect(pages).toEqual([
      {
        tenantId: 'urn:t1',
        status: 'ok',
        next: 'NTA=',
        rows: [
          {
            id: 'MjU=:0',
            tenantId: 'urn:t1',
            occurredAt: storedEvent.timestamp,
            namespace: 'form-service',
            name: 'form-submitted',
            correlationId: 'submission-1',
          },
        ],
      },
    ]);
  });

  it('reports a refused or unreachable tenant as an error', async () => {
    jest.mocked(tenantFetch).mockResolvedValueOnce(failed(401)).mockRejectedValueOnce(new Error('offline'));

    const pages = await tenantTokenEventSource([{ tenant: tenant(1) }, { tenant: tenant(2) }], query, 25);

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
      return ok({ 'event-service': { event: [] } });
    });

    await tenantTokenEventSource(
      Array.from({ length: 12 }, (_, i) => ({ tenant: tenant(i) })),
      query,
      25,
    );

    expect(most).toBe(4);
  });
});

describe('adminEventSource', () => {
  beforeEach(() => jest.resetAllMocks());

  it('asks the workspace service for every tenant in one request', async () => {
    const row = { id: ':0', occurredAt: query.occurredTo, namespace: 'n', name: 'e' };
    jest.mocked(apiFetch).mockResolvedValue(
      ok({
        pages: [
          { tenantId: 'urn:t1', status: 'ok', events: [row], next: 'MjU=' },
          { tenantId: 'urn:t2', status: 'error' },
        ],
      }),
    );

    const pages = await adminEventSource(
      [{ tenant: tenant(1), after: 'MjU=' }, { tenant: tenant(2) }],
      { ...query, namespace: 'n' },
      25,
    );

    const [url, init] = jest.mocked(apiFetch).mock.calls[0];
    expect(url).toBe('/api/events/pages');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      tenants: [{ id: 'urn:t1', after: 'MjU=' }, { id: 'urn:t2' }],
      query: { ...query, namespace: 'n' },
      top: 25,
    });
    expect(pages).toEqual([
      { tenantId: 'urn:t1', status: 'ok', next: 'MjU=', rows: [{ ...row, tenantId: 'urn:t1' }] },
      { tenantId: 'urn:t2', status: 'error' },
    ]);
  });

  it('splits more than 100 tenants across requests', async () => {
    jest.mocked(apiFetch).mockImplementation(async (_url, init) =>
      ok({
        pages: JSON.parse(String(init?.body)).tenants.map(({ id }: { id: string }) => ({
          tenantId: id,
          status: 'ok',
          events: [],
        })),
      }),
    );

    const pages = await adminEventSource(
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

    const pages = await adminEventSource([{ tenant: tenant(1) }, { tenant: tenant(2) }], query, 25);

    expect(pages).toEqual([
      { tenantId: 'urn:t1', status: 'error' },
      { tenantId: 'urn:t2', status: 'error' },
    ]);
  });
});
