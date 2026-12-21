import { apiFetch, tenantFetch } from '../tokenHandler';
import type {
  AuditCatalog,
  AuditCatalogSource,
  AuditQuery,
  AuditRow,
  AuditSource,
  CrossTenantSource,
  TenantPage,
} from './types';

const ADMIN_TENANTS_PER_REQUEST = 100;
export const CONCURRENT_TENANT_READS = 4;

interface AuditServiceEvent {
  id: string;
  occurredAt: string;
  namespace: string;
  action: string;
  severity: string;
  actor?: { id?: string; name?: string; email?: string };
}

// A failed sign-in's name is whatever was typed, and its ID is 'unknown' when no account matched, so neither shows.
const FAILED_SIGN_INS = ['user.login-failed', 'service-account.login-failed'];
const UNKNOWN_ACTOR_ID = 'unknown';
const SERVICE_ACCOUNT_PREFIX = 'service-account-';

// 'service-account-urn:ads:platform:form-service' reads as 'form-service', as the Service column names it.
const shortServiceName = (name?: string) =>
  name?.startsWith(SERVICE_ACCOUNT_PREFIX)
    ? name.slice(SERVICE_ACCOUNT_PREFIX.length).replace(/^urn:ads:platform:/, '')
    : name;

// Otherwise the same rule as Tenant Management's Audit page: name, else email, else ID.
function actorOf(action: string, actor?: { id?: string; name?: string; email?: string }): string | undefined {
  const name = FAILED_SIGN_INS.includes(action) ? undefined : shortServiceName(actor?.name);
  const id = actor?.id === UNKNOWN_ACTOR_ID ? undefined : actor?.id;
  return name || actor?.email || id || undefined;
}

export async function mapWithLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// Keeps only the approved fields; the rest of audit-service's response is never displayed.
function toAuditRow(tenantId: string, event: AuditServiceEvent): AuditRow {
  return {
    id: event.id,
    tenantId,
    occurredAt: event.occurredAt,
    namespace: event.namespace,
    action: event.action,
    severity: event.severity,
    actor: actorOf(event.action, event.actor),
  };
}

function eventsPath({ namespace, ...filters }: AuditQuery, top: number, after?: string): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  params.set('top', String(top));
  if (after) params.set('after', after);
  return `/audit/v1${namespace ? `/${encodeURIComponent(namespace)}` : ''}/events?${params}`;
}

export const tenantTokenSource: AuditSource = (requests, query, top, signal) =>
  mapWithLimit(requests, CONCURRENT_TENANT_READS, async ({ tenant, after }): Promise<TenantPage> => {
    try {
      const res = await tenantFetch(tenant.id, 'audit-service', eventsPath(query, top, after), { signal });
      if (!res.ok) return { tenantId: tenant.id, status: 'error' };
      const body = (await res.json()) as { results?: AuditServiceEvent[]; page?: { next?: string } };
      return {
        tenantId: tenant.id,
        status: 'ok',
        rows: (body.results ?? []).map((event) => toAuditRow(tenant.id, event)),
        next: body.page?.next,
      };
    } catch {
      return { tenantId: tenant.id, status: 'error' };
    }
  });

// Event Logs and Feedback read at most 100 tenants per workspace service request.
export function inAdminBatches<T>(items: T[]): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += ADMIN_TENANTS_PER_REQUEST) {
    batches.push(items.slice(i, i + ADMIN_TENANTS_PER_REQUEST));
  }
  return batches;
}

// The workspace service reads all the tenants in one request to audit-service.
export const adminSource: CrossTenantSource<AuditRow, AuditQuery> = {
  async page(tenants, query, top, after, signal) {
    try {
      const res = await apiFetch('/api/audit/pages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({ tenants: tenants.map(({ id }) => ({ id })), query, top, after }),
      });
      if (!res.ok) return null;
      const { events, next } = (await res.json()) as { events: AuditRow[]; next?: string };
      return { rows: events, next };
    } catch {
      return null;
    }
  },
};

function mergeCatalogs(catalogs: AuditCatalog[]): AuditCatalog {
  const actionsByNamespace = new Map<string, Set<string>>();
  for (const { namespace, actions } of catalogs.flat()) {
    const known = actionsByNamespace.get(namespace) ?? new Set<string>();
    actions.forEach((action) => known.add(action));
    actionsByNamespace.set(namespace, known);
  }
  return [...actionsByNamespace.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([namespace, actions]) => ({ namespace, actions: [...actions].sort() }));
}

// A tenant whose list can't be read only leaves its services out of the picker.
export const tenantTokenCatalog: AuditCatalogSource = async (tenants) =>
  mergeCatalogs(
    await mapWithLimit(tenants, CONCURRENT_TENANT_READS, async (tenant): Promise<AuditCatalog> => {
      try {
        const res = await tenantFetch(tenant.id, 'audit-service', '/audit/v1/actions');
        if (!res.ok) return [];
        const listings = (await res.json()) as Array<{ application: string; actions?: Array<{ name: string }> }>;
        return listings.map(({ application, actions = [] }) => ({
          namespace: application,
          actions: actions.map(({ name }) => name),
        }));
      } catch {
        return [];
      }
    }),
  );

export const adminCatalog: AuditCatalogSource = async (tenants) => {
  const query = tenants.length === 1 ? `?${new URLSearchParams({ tenantId: tenants[0].id })}` : '';
  try {
    const res = await apiFetch(`/api/audit/actions${query}`);
    if (!res.ok) return [];
    return ((await res.json()) as { services: AuditCatalog }).services;
  } catch {
    return [];
  }
};
