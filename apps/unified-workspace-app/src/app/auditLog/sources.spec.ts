import { apiFetch, tenantFetch } from '../tokenHandler';
import { adminCatalog, adminSource, tenantTokenCatalog, tenantTokenSource } from './sources';

jest.mock('../tokenHandler');

const query = { occurredFrom: '2026-12-15T00:00:00.000Z', occurredTo: '2026-12-15T12:00:00.000Z' };
const tenant = (n: number) => ({ id: `urn:t${n}`, name: `Tenant ${n}` });
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const failed = (status: number) => ({ ok: false, status, json: async () => ({}) }) as Response;
const storedEvent = {
  id: 'e1',
  occurredAt: '2026-12-15T10:00:00.000Z',
  namespace: 'form-service',
  action: 'form-submitted',
  status: 'success',
  severity: 'info',
  category: 'runtime',
  actor: { type: 'user', name: 'Pat', email: 'pat@gov.ab.ca', id: 'u1' },
  resource: { type: 'form', name: 'Pat application', id: 'f1' },
  changeSet: { before: {}, after: {} },
};

describe('tenantTokenSource', () => {
  beforeEach(() => jest.resetAllMocks());

  it("reads each tenant's audit events with its own token", async () => {
    jest.mocked(tenantFetch).mockResolvedValue(ok({ results: [storedEvent], page: { next: 'c2' } }));

    const pages = await tenantTokenSource(
      [{ tenant: tenant(1), after: 'c1' }],
      { ...query, namespace: 'form-service', severity: 'warning' },
      25,
    );

    const [tenantId, target, path] = jest.mocked(tenantFetch).mock.calls[0];
    const url = new URL(path, 'https://w.example');
    expect([tenantId, target, url.pathname]).toEqual(['urn:t1', 'audit-service', '/audit/v1/form-service/events']);
    expect(Object.fromEntries(url.searchParams)).toEqual({ ...query, severity: 'warning', top: '25', after: 'c1' });
    expect(pages).toEqual([
      {
        tenantId: 'urn:t1',
        status: 'ok',
        next: 'c2',
        rows: [
          {
            id: 'e1',
            tenantId: 'urn:t1',
            occurredAt: '2026-12-15T10:00:00.000Z',
            namespace: 'form-service',
            action: 'form-submitted',
            severity: 'info',
            actor: 'Pat',
          },
        ],
      },
    ]);
  });

  it('passes the cancel signal on to each tenant request', async () => {
    jest.mocked(tenantFetch).mockResolvedValue(ok({ results: [] }));
    const controller = new AbortController();

    await tenantTokenSource([{ tenant: tenant(1) }], query, 25, controller.signal);

    expect(jest.mocked(tenantFetch).mock.calls[0][3]?.signal).toBe(controller.signal);
  });

  it('shows the actor by name, else email, else ID, as Tenant Management does', async () => {
    jest.mocked(tenantFetch).mockResolvedValue(
      ok({
        results: [
          { ...storedEvent, id: 'p', actor: { id: 'u1', type: 'user', email: 'pat@gov.ab.ca', name: 'Pat' } },
          { ...storedEvent, id: 'e', actor: { id: 'u3', type: 'user', email: 'sam@gov.ab.ca' } },
          { ...storedEvent, id: 'k', actor: { id: 'u2', type: 'user' } },
          {
            ...storedEvent,
            id: 's',
            actor: { id: 'uuid', type: 'service', name: 'service-account-urn:ads:platform:x' },
          },
          { ...storedEvent, id: 'y', actor: { id: 'urn:ads:platform:audit-service', type: 'system' } },
        ],
      }),
    );

    const [page] = await tenantTokenSource([{ tenant: tenant(1) }], query, 25);

    const rows = page.status === 'ok' ? page.rows : [];
    expect(rows.map(({ id, actor }) => [id, actor])).toEqual([
      ['p', 'Pat'],
      ['e', 'sam@gov.ab.ca'],
      ['k', 'u2'],
      ['s', 'x'],
      ['y', 'urn:ads:platform:audit-service'],
    ]);
  });

  it('never shows the name typed into a failed sign-in', async () => {
    jest.mocked(tenantFetch).mockResolvedValue(
      ok({
        results: [
          {
            ...storedEvent,
            id: 'u',
            action: 'user.login-failed',
            actor: { id: 'unknown', type: 'user', name: 'typed' },
          },
          {
            ...storedEvent,
            id: 'k',
            action: 'user.login-failed',
            actor: { id: 'user-7', type: 'user', name: 'typed' },
          },
        ],
      }),
    );

    const [page] = await tenantTokenSource([{ tenant: tenant(1) }], query, 25);

    const rows = page.status === 'ok' ? page.rows : [];
    expect(rows.map(({ id, actor }) => [id, actor])).toEqual([
      ['u', undefined],
      ['k', 'user-7'],
    ]);
  });

  it('reports a refused or unreachable tenant as an error', async () => {
    jest.mocked(tenantFetch).mockResolvedValueOnce(failed(401)).mockRejectedValueOnce(new Error('offline'));

    const pages = await tenantTokenSource([{ tenant: tenant(1) }, { tenant: tenant(2) }], query, 25);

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
      return ok({ results: [] });
    });

    await tenantTokenSource(
      Array.from({ length: 12 }, (_, i) => ({ tenant: tenant(i) })),
      query,
      25,
    );

    expect(most).toBe(4);
  });
});

describe('adminSource', () => {
  beforeEach(() => jest.resetAllMocks());

  it('asks the workspace service for every tenant in one request', async () => {
    jest.mocked(apiFetch).mockResolvedValue(
      ok({
        pages: [
          { tenantId: 'urn:t1', status: 'ok', events: [{ id: 'e1', occurredAt: query.occurredTo }], next: 'c2' },
          { tenantId: 'urn:t2', status: 'error' },
        ],
      }),
    );

    const pages = await adminSource([{ tenant: tenant(1), after: 'c1' }, { tenant: tenant(2) }], query, 25);

    const [url, init] = jest.mocked(apiFetch).mock.calls[0];
    expect(url).toBe('/api/audit/pages');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      tenants: [{ id: 'urn:t1', after: 'c1' }, { id: 'urn:t2' }],
      query,
      top: 25,
    });
    expect(pages).toEqual([
      {
        tenantId: 'urn:t1',
        status: 'ok',
        next: 'c2',
        rows: [{ id: 'e1', occurredAt: query.occurredTo, tenantId: 'urn:t1' }],
      },
      { tenantId: 'urn:t2', status: 'error' },
    ]);
  });

  it('passes the cancel signal on to the workspace service request', async () => {
    jest.mocked(apiFetch).mockResolvedValue(ok({ pages: [] }));
    const controller = new AbortController();

    await adminSource([{ tenant: tenant(1) }], query, 25, controller.signal);

    expect(jest.mocked(apiFetch).mock.calls[0][1]?.signal).toBe(controller.signal);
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

    const pages = await adminSource(
      Array.from({ length: 150 }, (_, i) => ({ tenant: tenant(i) })),
      query,
      25,
    );

    expect(jest.mocked(apiFetch)).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(jest.mocked(apiFetch).mock.calls[0][1]?.body)).tenants).toHaveLength(100);
    expect(pages).toHaveLength(150);
  });

  it('marks every tenant in a refused request as an error', async () => {
    jest.mocked(apiFetch).mockResolvedValue(failed(403));

    const pages = await adminSource([{ tenant: tenant(1) }, { tenant: tenant(2) }], query, 25);

    expect(pages).toEqual([
      { tenantId: 'urn:t1', status: 'error' },
      { tenantId: 'urn:t2', status: 'error' },
    ]);
  });
});

describe('tenantTokenCatalog', () => {
  beforeEach(() => jest.resetAllMocks());

  it("merges each tenant's services and actions, sorted, without duplicates", async () => {
    jest.mocked(tenantFetch).mockImplementation(async (tenantId) =>
      ok(
        tenantId === 'urn:t1'
          ? [
              { application: 'form-service', actions: [{ name: 'form-submitted' }] },
              { application: 'app-one', actions: [{ name: 'opened' }] },
            ]
          : [{ application: 'form-service', actions: [{ name: 'form-deleted' }, { name: 'form-submitted' }] }],
      ),
    );

    const catalog = await tenantTokenCatalog([tenant(1), tenant(2)]);

    expect(jest.mocked(tenantFetch).mock.calls.map(([id, target, path]) => [id, target, path])).toEqual([
      ['urn:t1', 'audit-service', '/audit/v1/actions'],
      ['urn:t2', 'audit-service', '/audit/v1/actions'],
    ]);
    expect(catalog).toEqual([
      { namespace: 'app-one', actions: ['opened'] },
      { namespace: 'form-service', actions: ['form-deleted', 'form-submitted'] },
    ]);
  });

  it('leaves out a tenant whose list fails', async () => {
    jest
      .mocked(tenantFetch)
      .mockResolvedValueOnce(ok([{ application: 'form-service', actions: [{ name: 'form-submitted' }] }]))
      .mockResolvedValueOnce(failed(503));

    await expect(tenantTokenCatalog([tenant(1), tenant(2)])).resolves.toEqual([
      { namespace: 'form-service', actions: ['form-submitted'] },
    ]);
  });
});

describe('adminCatalog', () => {
  beforeEach(() => jest.resetAllMocks());

  it("reads the core services for several tenants, and one tenant's own services for one", async () => {
    jest
      .mocked(apiFetch)
      .mockResolvedValue(ok({ services: [{ namespace: 'form-service', actions: ['form-submitted'] }] }));

    const many = await adminCatalog([tenant(1), tenant(2)]);
    await adminCatalog([tenant(1)]);

    expect(many).toEqual([{ namespace: 'form-service', actions: ['form-submitted'] }]);
    expect(jest.mocked(apiFetch).mock.calls.map(([url]) => url)).toEqual([
      '/api/audit/actions',
      `/api/audit/actions?tenantId=${encodeURIComponent('urn:t1')}`,
    ]);
  });

  it('gives an empty list when the request fails', async () => {
    jest.mocked(apiFetch).mockResolvedValue(failed(502));

    await expect(adminCatalog([tenant(1)])).resolves.toEqual([]);
  });
});
