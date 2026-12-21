import type { AuditRow, AuditTenant, CrossTenantSource, LogRow, LogSource } from './types';

// A page of 25 across many tenants rarely needs more than a few rows from each, so each is first asked for 5; a tenant
// that runs out before the page is full is then asked for 25.
const FIRST_TENANT_PAGE_SIZE = 5;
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
  const firstPageSize = tenants.length === 1 ? SINGLE_TENANT_PAGE_SIZE : FIRST_TENANT_PAGE_SIZE;

  // Every tenant starts in the first refill, so a refill asks either all new tenants or only ones that ran out. No tenant
  // is asked for more than `count` rows, so a short list (Overview) asks for less.
  async function refill(count: number): Promise<void> {
    const empty = states.filter((s) => !s.failed && s.buffer.length === 0 && (!s.started || s.next));
    if (empty.length === 0) return;
    const top = Math.min(empty[0].started ? pageSize : firstPageSize, count);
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
      await refill(count);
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

// One cursor across every tenant; a failed page reports every tenant as failed and ends the list.
export function createCrossTenantReader<R extends LogRow, Q>(
  tenants: AuditTenant[],
  source: CrossTenantSource<R, Q>,
  query: Q,
  { signal }: AuditMergeOptions = {},
) {
  const allFailed = tenants.map((t) => t.id);
  let next: string | undefined;
  let ended = tenants.length === 0;
  let failed = false;

  async function take(count: number): Promise<AuditBatch<R>> {
    if (ended) return { rows: [], hasMore: false, failedTenantIds: failed ? allFailed : [] };
    const page = await source.page(tenants, query, count, next, signal);
    failed = !page;
    next = page?.next;
    ended = !next;
    return page
      ? { rows: page.rows, hasMore: !ended, failedTenantIds: [] }
      : { rows: [], hasMore: false, failedTenantIds: allFailed };
  }

  return { take };
}
