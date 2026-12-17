import type { AuditRow, AuditTenant, LogRow, LogSource } from './types';

const TENANT_PAGE_SIZE = 25;
const SINGLE_TENANT_PAGE_SIZE = 50;

export interface AuditBatch<R extends LogRow = AuditRow> {
  rows: R[];
  hasMore: boolean;
  failedTenantIds: string[];
}

interface TenantState<R> {
  tenant: AuditTenant;
  buffer: R[];
  next?: string;
  started: boolean;
  failed: boolean;
}

const newerFirst = (a: LogRow, b: LogRow) =>
  Date.parse(b.occurredAt) - Date.parse(a.occurredAt) ||
  a.tenantId.localeCompare(b.tenantId) ||
  a.id.localeCompare(b.id);

export interface AuditMergeOptions {
  signal?: AbortSignal;
}

// Before each row is taken, every tenant that could still hold a newer row has one buffered, so the order is exact.
export function createAuditMerge<R extends LogRow, Q>(
  tenants: AuditTenant[],
  source: LogSource<R, Q>,
  query: Q,
  { signal }: AuditMergeOptions = {},
) {
  const states: Array<TenantState<R>> = tenants.map((tenant) => ({
    tenant,
    buffer: [],
    started: false,
    failed: false,
  }));
  const pageSize = tenants.length === 1 ? SINGLE_TENANT_PAGE_SIZE : TENANT_PAGE_SIZE;

  async function refill(top: number): Promise<void> {
    const empty = states.filter((s) => !s.failed && s.buffer.length === 0 && (!s.started || s.next));
    if (empty.length === 0) return;
    const requests = empty.map((s) => ({ tenant: s.tenant, after: s.next }));
    const pages = new Map((await source(requests, query, top, signal)).map((p) => [p.tenantId, p]));
    for (const state of empty) {
      const page = pages.get(state.tenant.id);
      state.started = true;
      if (!page || page.status === 'error') {
        state.failed = true;
        state.next = undefined;
      } else {
        state.buffer = [...page.rows].sort(newerFirst);
        state.next = page.rows.length > 0 ? page.next : undefined;
      }
    }
  }

  async function take(count: number): Promise<AuditBatch<R>> {
    const rows: R[] = [];
    while (rows.length < count) {
      // A tenant can contribute at most `count` rows, so a short list (Overview) asks for less.
      await refill(Math.min(pageSize, count));
      const candidates = states.filter((s) => s.buffer.length > 0);
      if (candidates.length === 0) break;
      const newest = candidates.reduce((a, b) => (newerFirst(a.buffer[0], b.buffer[0]) <= 0 ? a : b));
      rows.push(newest.buffer.shift() as R);
    }
    return {
      rows,
      hasMore: states.some((s) => s.buffer.length > 0 || Boolean(s.next)),
      failedTenantIds: states.filter((s) => s.failed).map((s) => s.tenant.id),
    };
  }

  return { take };
}
