import { createAuditMerge, createCrossTenantReader } from './merge';
import type { AuditRow, AuditSource, CrossTenantSource, TenantPage } from './types';

const row = (tenantId: string, hour: number, id = `${tenantId}-${hour}`): AuditRow => ({
  id,
  tenantId,
  occurredAt: new Date(Date.UTC(2026, 11, 15, hour)).toISOString(),
  namespace: 'form-service',
  action: 'a',
  severity: 'info',
});
const query = { occurredFrom: '2026-12-15T00:00:00.000Z', occurredTo: '2026-12-16T00:00:00.000Z' };

// Serves each tenant's rows (newest first) in pages; the cursor is the next index.
function fakeSource(data: Record<string, AuditRow[]>, failing: string[] = []) {
  return jest.fn<ReturnType<AuditSource>, Parameters<AuditSource>>(async (requests, _query, top) =>
    requests.map(({ tenant, after }): TenantPage => {
      if (failing.includes(tenant.id)) return { tenantId: tenant.id, status: 'error' };
      const start = Number(after ?? 0);
      const rows = data[tenant.id].slice(start, start + top);
      const more = start + top < data[tenant.id].length;
      return { tenantId: tenant.id, status: 'ok', rows, next: more ? String(start + top) : undefined };
    }),
  );
}
const tenants = (...ids: string[]) => ids.map((id) => ({ id, name: id }));
const labels = (batch: { rows: AuditRow[] }) =>
  batch.rows.map((r) => `${r.tenantId}${new Date(r.occurredAt).getUTCHours()}`);

describe('createAuditMerge', () => {
  it('merges tenants newest first', async () => {
    const source = fakeSource({
      A: [row('A', 10), row('A', 7), row('A', 4)],
      B: [row('B', 9), row('B', 8), row('B', 1)],
    });

    const batch = await createAuditMerge(tenants('A', 'B'), source, query).take(50);

    expect(labels(batch)).toEqual(['A10', 'B9', 'B8', 'A7', 'A4', 'B1']);
    expect(batch.hasMore).toBe(false);
  });

  it('first asks every tenant for 5 in one call, or one tenant for 50', async () => {
    const many = fakeSource({ A: [], B: [] });
    const one = fakeSource({ A: [] });

    await createAuditMerge(tenants('A', 'B'), many, query).take(25);
    await createAuditMerge(tenants('A'), one, query).take(50);

    expect(many).toHaveBeenCalledTimes(1);
    expect(many.mock.calls[0][2]).toBe(5);
    expect(one.mock.calls[0][2]).toBe(50);
  });

  it('asks each tenant for no more than the rows it was asked for', async () => {
    const source = fakeSource({ A: [], B: [] });

    await createAuditMerge(tenants('A', 'B'), source, query).take(3);

    expect(source.mock.calls[0][2]).toBe(3);
  });

  it('asks only a tenant that runs out for its next page, and for 25', async () => {
    const busy = Array.from({ length: 30 }, (_, i) => row('A', 23, `a${String(i).padStart(2, '0')}`));
    const source = fakeSource({ A: busy, B: [row('B', 1)] });

    const batch = await createAuditMerge(tenants('A', 'B'), source, query).take(50);

    expect(batch.rows).toHaveLength(31);
    expect(source).toHaveBeenCalledTimes(2);
    expect(source.mock.calls[1][0]).toEqual([{ tenant: { id: 'A', name: 'A' }, after: '5' }]);
    expect(source.mock.calls[1][2]).toBe(25);
  });

  it('continues where it left off, without repeating rows, even with equal timestamps', async () => {
    const same = (tenantId: string, id: string) => row(tenantId, 5, id);
    const source = fakeSource({ A: [same('A', 'a1'), same('A', 'a2')], B: [same('B', 'b1'), same('B', 'b2')] });
    const merge = createAuditMerge(tenants('A', 'B'), source, query);

    const first = await merge.take(3);
    const second = await merge.take(3);

    expect([...first.rows, ...second.rows].map((r) => r.id)).toEqual(['a1', 'a2', 'b1', 'b2']);
    expect(first.hasMore).toBe(true);
    expect(second.hasMore).toBe(false);
  });

  it('reports a failed tenant and still returns the others, without asking it again', async () => {
    const source = fakeSource({ A: [row('A', 3)], B: [] }, ['B']);
    const merge = createAuditMerge(tenants('A', 'B'), source, query);

    const batch = await merge.take(50);
    await merge.take(50);

    expect(labels(batch)).toEqual(['A3']);
    expect(batch.failedTenantIds).toEqual(['B']);
    expect(source).toHaveBeenCalledTimes(1);
  });

  it('stops on an empty page that still claims more', async () => {
    const source = jest.fn<ReturnType<AuditSource>, Parameters<AuditSource>>(async (requests) =>
      requests.map(({ tenant }) => ({ tenantId: tenant.id, status: 'ok', rows: [], next: 'again' })),
    );

    const batch = await createAuditMerge(tenants('A'), source, query).take(50);

    expect(batch).toEqual({ rows: [], hasMore: false, failedTenantIds: [] });
    expect(source).toHaveBeenCalledTimes(1);
  });

  it('passes the cancel signal on to the source', async () => {
    const source = fakeSource({ A: [] });
    const controller = new AbortController();

    await createAuditMerge(tenants('A'), source, query, { signal: controller.signal }).take(50);

    expect(source.mock.calls[0][3]).toBe(controller.signal);
  });

  it('reads nothing for no tenants', async () => {
    const source = fakeSource({});

    await expect(createAuditMerge([], source, query).take(50)).resolves.toEqual({
      rows: [],
      hasMore: false,
      failedTenantIds: [],
    });
    expect(source).not.toHaveBeenCalled();
  });
});

describe('createCrossTenantReader', () => {
  type Page = CrossTenantSource<AuditRow, typeof query>['page'];
  const crossSource = (pages: Array<Awaited<ReturnType<Page>>>) => ({
    page: jest.fn<ReturnType<Page>, Parameters<Page>>(async () => (pages.length ? (pages.shift() ?? null) : null)),
  });

  it('follows one cursor, count rows at a time', async () => {
    const source = crossSource([{ rows: [row('A', 9), row('B', 8)], next: 'c2' }, { rows: [row('A', 7)] }]);
    const reader = createCrossTenantReader(tenants('A', 'B'), source, query);

    const first = await reader.take(2);
    const second = await reader.take(2);

    expect(labels(first)).toEqual(['A9', 'B8']);
    expect(first.hasMore).toBe(true);
    expect(labels(second)).toEqual(['A7']);
    expect(second.hasMore).toBe(false);
    expect(source.page.mock.calls.map(([, , top, after]) => [top, after])).toEqual([
      [2, undefined],
      [2, 'c2'],
    ]);
  });

  it('reports every tenant as failed when the page fails, and asks no more', async () => {
    const source = crossSource([null]);
    const reader = createCrossTenantReader(tenants('A', 'B'), source, query);

    expect(await reader.take(25)).toEqual({ rows: [], hasMore: false, failedTenantIds: ['A', 'B'] });
    await reader.take(25);
    expect(source.page).toHaveBeenCalledTimes(1);
  });

  it('asks nothing for no tenants', async () => {
    const source = crossSource([]);

    await expect(createCrossTenantReader([], source, query).take(25)).resolves.toEqual({
      rows: [],
      hasMore: false,
      failedTenantIds: [],
    });
    expect(source.page).not.toHaveBeenCalled();
  });

  it('passes the cancel signal on', async () => {
    const source = crossSource([{ rows: [] }]);
    const controller = new AbortController();

    await createCrossTenantReader(tenants('A'), source, query, { signal: controller.signal }).take(25);

    expect(source.page.mock.calls[0][4]).toBe(controller.signal);
  });
});
