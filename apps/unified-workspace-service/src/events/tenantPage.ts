import { serviceUrl } from '../adsp/directory';
import { failureOf, getTenantData, readEachTenant } from '../adsp/tenantReads';
import { logger } from '../logger';
import type { EventQuery, TenantPageRequest } from './pagesRequest';

interface StoredEvent {
  timestamp: string;
  correlationId?: string;
  context?: { namespace?: string; name?: string };
}

export interface EventRow {
  id: string;
  occurredAt: string;
  namespace: string;
  name: string;
  correlationId?: string;
}

export type TenantPage =
  | { tenantId: string; status: 'ok'; events: EventRow[]; next?: string }
  | { tenantId: string; status: 'error' };

// Payloads carry applicants' details, so only these fields leave the service. Event records have no ID, so a row is
// named by the page it came from and its place on that page.
function toEventRow(page: string, index: number, { timestamp, correlationId, context }: StoredEvent): EventRow {
  return {
    id: `${page}:${index}`,
    occurredAt: timestamp,
    namespace: context?.namespace ?? '',
    name: context?.name ?? '',
    ...(correlationId ? { correlationId } : {}),
  };
}

function eventsUrl({ id, after }: TenantPageRequest, query: EventQuery, top: number): string {
  const { occurredFrom, occurredTo, namespace, name, correlationId } = query;
  const params = new URLSearchParams({
    tenantId: id,
    timestampMin: occurredFrom,
    timestampMax: occurredTo,
    top: String(top),
  });
  if (namespace || name) params.set('context', JSON.stringify({ namespace, name }));
  if (correlationId) params.set('correlationId', correlationId);
  if (after) params.set('after', after);
  return `${serviceUrl('value-service')}/value/v1/event-service/values/event?${params}`;
}

export async function readTenantPage(
  token: string,
  tenant: TenantPageRequest,
  query: EventQuery,
  top: number,
): Promise<TenantPage> {
  try {
    const data = await getTenantData<{ 'event-service'?: { event?: StoredEvent[] }; page?: { next?: string } }>(
      eventsUrl(tenant, query, top),
      token,
    );
    const page = tenant.after ?? '';
    return {
      tenantId: tenant.id,
      status: 'ok',
      events: (data['event-service']?.event ?? []).map((event, index) => toEventRow(page, index, event)),
      next: data.page?.next,
    };
  } catch (err) {
    logger.warn(`Events for ${tenant.id} unavailable: ${failureOf(err)}`);
    return { tenantId: tenant.id, status: 'error' };
  }
}

export function readPages(
  token: string,
  tenants: TenantPageRequest[],
  query: EventQuery,
  top: number,
  callerGone: () => boolean,
): Promise<TenantPage[]> {
  return readEachTenant(
    tenants,
    (tenant) => readTenantPage(token, tenant, query, top),
    (tenant): TenantPage => ({ tenantId: tenant.id, status: 'error' }),
    callerGone,
  );
}
