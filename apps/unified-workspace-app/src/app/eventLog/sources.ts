import { CONCURRENT_TENANT_READS, inAdminBatches, mapWithLimit } from '../auditLog/sources';
import type { LogPage, TenantPageRequest } from '../auditLog/types';
import { apiFetch, tenantFetch } from '../tokenHandler';
import type { EventQuery, EventRow, EventSource } from './types';

interface StoredEvent {
  timestamp: string;
  correlationId?: string;
  context?: { namespace?: string; name?: string };
}

type AdminPage =
  | { tenantId: string; status: 'ok'; events?: Array<Omit<EventRow, 'tenantId'>>; next?: string }
  | { tenantId: string; status: 'error' };

// Payloads carry applicants' details, so only these fields are kept. Event records have no ID, so a row is named by
// the page it came from and its place on that page, as the workspace service names them.
const toEventRow = (tenantId: string, page: string, index: number, event: StoredEvent): EventRow => ({
  id: `${page}:${index}`,
  tenantId,
  occurredAt: event.timestamp,
  namespace: event.context?.namespace ?? '',
  name: event.context?.name ?? '',
  ...(event.correlationId ? { correlationId: event.correlationId } : {}),
});

function eventsPath(query: EventQuery, top: number, after?: string): string {
  const { occurredFrom, occurredTo, namespace, name, correlationId } = query;
  const params = new URLSearchParams({ timestampMin: occurredFrom, timestampMax: occurredTo, top: String(top) });
  if (namespace || name) params.set('context', JSON.stringify({ namespace, name }));
  if (correlationId) params.set('correlationId', correlationId);
  if (after) params.set('after', after);
  return `/value/v1/event-service/values/event?${params}`;
}

export const tenantTokenEventSource: EventSource = (requests, query, top, signal) =>
  mapWithLimit(requests, CONCURRENT_TENANT_READS, async ({ tenant, after }): Promise<LogPage<EventRow>> => {
    try {
      const res = await tenantFetch(tenant.id, 'value-service', eventsPath(query, top, after), { signal });
      if (!res.ok) return { tenantId: tenant.id, status: 'error' };
      const body = (await res.json()) as { 'event-service'?: { event?: StoredEvent[] }; page?: { next?: string } };
      return {
        tenantId: tenant.id,
        status: 'ok',
        rows: (body['event-service']?.event ?? []).map((event, index) =>
          toEventRow(tenant.id, after ?? '', index, event),
        ),
        next: body.page?.next,
      };
    } catch {
      return { tenantId: tenant.id, status: 'error' };
    }
  });

async function readAdminBatch(
  batch: TenantPageRequest[],
  query: EventQuery,
  top: number,
  signal?: AbortSignal,
): Promise<Array<LogPage<EventRow>>> {
  const failed = (): Array<LogPage<EventRow>> => batch.map(({ tenant }) => ({ tenantId: tenant.id, status: 'error' }));
  try {
    const res = await apiFetch('/api/events/pages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({ tenants: batch.map(({ tenant, after }) => ({ id: tenant.id, after })), query, top }),
    });
    if (!res.ok) return failed();
    const { pages } = (await res.json()) as { pages: AdminPage[] };
    return pages.map(
      (page): LogPage<EventRow> =>
        page.status === 'ok'
          ? {
              tenantId: page.tenantId,
              status: 'ok',
              rows: (page.events ?? []).map((event) => ({ ...event, tenantId: page.tenantId })),
              next: page.next,
            }
          : { tenantId: page.tenantId, status: 'error' },
    );
  } catch {
    return failed();
  }
}

export const adminEventSource: EventSource = async (requests, query, top, signal) =>
  (await Promise.all(inAdminBatches(requests).map((batch) => readAdminBatch(batch, query, top, signal)))).flat();
