import { serviceUrl } from '../adsp/directory';
import { failureOf, getTenantData, readEachTenant } from '../adsp/tenantReads';
import { logger } from '../logger';
import type { AuditQuery, TenantPageRequest } from './pagesRequest';

interface StoredAuditEvent {
  id: string;
  occurredAt: string;
  namespace: string;
  action: string;
  severity: string;
  actor?: { id?: string; name?: string; email?: string };
}

export interface AuditRow {
  id: string;
  occurredAt: string;
  namespace: string;
  action: string;
  severity: string;
  actor?: string;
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

export type TenantPage =
  | { tenantId: string; status: 'ok'; events: AuditRow[]; next?: string }
  | { tenantId: string; status: 'error' };

// The only place audit events are shaped for AUW, so personal information never leaves the service.
function toAuditRow(event: StoredAuditEvent): AuditRow {
  return {
    id: event.id,
    occurredAt: event.occurredAt,
    namespace: event.namespace,
    action: event.action,
    severity: event.severity,
    actor: actorOf(event.action, event.actor),
  };
}

function eventsUrl({ id, after }: TenantPageRequest, { namespace, ...filters }: AuditQuery, top: number): string {
  const params = new URLSearchParams({ tenantId: id, top: String(top) });
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  if (after) params.set('after', after);
  const path = namespace ? `/${encodeURIComponent(namespace)}/events` : '/events';
  return `${serviceUrl('audit-service:v1')}${path}?${params}`;
}

export async function readTenantPage(
  token: string,
  tenant: TenantPageRequest,
  query: AuditQuery,
  top: number,
): Promise<TenantPage> {
  try {
    const data = await getTenantData<{ results?: StoredAuditEvent[]; page?: { next?: string } }>(
      eventsUrl(tenant, query, top),
      token,
    );
    return { tenantId: tenant.id, status: 'ok', events: (data.results ?? []).map(toAuditRow), next: data.page?.next };
  } catch (err) {
    logger.warn(`Audit events for ${tenant.id} unavailable: ${failureOf(err)}`);
    return { tenantId: tenant.id, status: 'error' };
  }
}

export function readPages(
  token: string,
  tenants: TenantPageRequest[],
  query: AuditQuery,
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
