import { act, renderHook, waitFor } from '@testing-library/react';
import type { AuditQuery, AuditRow, AuditSource, TenantPage } from './types';
import { useAuditLog } from './useAuditLog';

const row = (id: string, hour: number): AuditRow => ({
  id,
  tenantId: 'A',
  occurredAt: new Date(Date.UTC(2026, 11, 15, hour)).toISOString(),
  namespace: 'form-service',
  action: 'a',
  severity: 'info',
});
const tenants = [{ id: 'A', name: 'Alpha' }];
const query: AuditQuery = { occurredFrom: '2026-12-15T00:00:00.000Z', occurredTo: '2026-12-16T00:00:00.000Z' };
const page = (rows: AuditRow[], next?: string): TenantPage[] => [{ tenantId: 'A', status: 'ok', rows, next }];
const mockSource = () => jest.fn<ReturnType<AuditSource>, Parameters<AuditSource>>();

describe('useAuditLog', () => {
  it.each([
    ['a query arrives', null, query],
    ['the query changes', query, { ...query, severity: 'warning' }],
  ])('is loading from the render in which %s', async (_case, before: AuditQuery | null, after: AuditQuery) => {
    const source = mockSource().mockResolvedValue(page([row('e1', 9)]));
    const loadingByRender: boolean[] = [];
    const { result, rerender } = renderHook(
      (props) => {
        const state = useAuditLog(props);
        loadingByRender.push(state.loading);
        return state;
      },
      { initialProps: { tenants, source, query: before, pageSize: 25 } },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    loadingByRender.length = 0;

    rerender({ tenants, source, query: after, pageSize: 25 });

    expect(loadingByRender[0]).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it('reads a cross-tenant source by one cursor', async () => {
    const source = { page: jest.fn().mockResolvedValue({ rows: [row('e1', 9)], next: 'c2' }) };

    const { result } = renderHook(() => useAuditLog({ tenants, source, query, pageSize: 25 }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.rows.map((r) => r.id)).toEqual(['e1']);
    expect(result.current.hasMore).toBe(true);
    expect(source.page).toHaveBeenCalledWith(tenants, query, 25, undefined, expect.any(AbortSignal));
  });

  it('loads the first page, then appends the next one', async () => {
    const source = mockSource()
      .mockResolvedValueOnce(page([row('e1', 9), row('e2', 8)], 'c2'))
      .mockResolvedValueOnce(page([row('e3', 7)]));

    const { result } = renderHook(() => useAuditLog({ tenants, source, query, pageSize: 2 }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.rows.map((r) => r.id)).toEqual(['e1', 'e2']);
    expect(result.current.hasMore).toBe(true);

    await act(async () => result.current.loadMore());
    await waitFor(() => expect(result.current.loadingMore).toBe(false));

    expect(result.current.rows.map((r) => r.id)).toEqual(['e1', 'e2', 'e3']);
    expect(result.current.hasMore).toBe(false);
  });

  it('keeps the newest query when an older load finishes late', async () => {
    let finishOld: (pages: TenantPage[]) => void = () => undefined;
    const source = mockSource()
      .mockImplementationOnce(() => new Promise((resolve) => (finishOld = resolve)))
      .mockResolvedValueOnce(page([row('new', 9)]));

    const { result, rerender } = renderHook((props) => useAuditLog(props), {
      initialProps: { tenants, source, query, pageSize: 50 },
    });
    rerender({ tenants, source, query: { ...query, severity: 'warning' }, pageSize: 50 });
    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['new']));
    await act(async () => finishOld(page([row('old', 10)])));

    expect(result.current.rows.map((r) => r.id)).toEqual(['new']);
  });

  it('does not stay loading more when the query changes during a Load more', async () => {
    let finishMore: (pages: TenantPage[]) => void = () => undefined;
    const source = mockSource()
      .mockResolvedValueOnce(page([row('e1', 9)], 'c2'))
      .mockImplementationOnce(() => new Promise((resolve) => (finishMore = resolve)))
      .mockResolvedValueOnce(page([row('new', 9)]));
    const { result, rerender } = renderHook((props) => useAuditLog(props), {
      initialProps: { tenants, source, query, pageSize: 1 },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => result.current.loadMore());
    expect(result.current.loadingMore).toBe(true);
    rerender({ tenants, source, query: { ...query, severity: 'warning' }, pageSize: 1 });
    await waitFor(() => expect(result.current.rows.map((r) => r.id)).toEqual(['new']));
    await act(async () => finishMore(page([row('late', 8)])));

    expect(result.current.loadingMore).toBe(false);
    expect(result.current.rows.map((r) => r.id)).toEqual(['new']);
  });

  it('cancels the load it replaces', async () => {
    const source = mockSource()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockResolvedValue(page([]));

    const { rerender } = renderHook((props) => useAuditLog(props), {
      initialProps: { tenants, source, query, pageSize: 50 },
    });
    rerender({ tenants, source, query: { ...query, severity: 'warning' }, pageSize: 50 });
    await waitFor(() => expect(source).toHaveBeenCalledTimes(2));

    expect(source.mock.calls[0][3]?.aborted).toBe(true);
    expect(source.mock.calls[1][3]?.aborted).toBe(false);
  });

  it('cancels the current load when the page closes', async () => {
    const source = mockSource().mockImplementation(() => new Promise(() => undefined));

    const { unmount } = renderHook(() => useAuditLog({ tenants, source, query, pageSize: 50 }));
    await waitFor(() => expect(source).toHaveBeenCalled());
    unmount();

    expect(source.mock.calls[0][3]?.aborted).toBe(true);
  });

  it('loads nothing without a query', async () => {
    const source = mockSource();

    const { result } = renderHook(() => useAuditLog({ tenants, source, query: null, pageSize: 50 }));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(source).not.toHaveBeenCalled();
  });

  it('reloads from the start on reload', async () => {
    const source = mockSource().mockResolvedValue(page([row('e1', 9)]));
    const { result } = renderHook(() => useAuditLog({ tenants, source, query, pageSize: 50 }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => result.current.reload());
    await waitFor(() => expect(source).toHaveBeenCalledTimes(2));

    expect(result.current.rows.map((r) => r.id)).toEqual(['e1']);
  });
});
