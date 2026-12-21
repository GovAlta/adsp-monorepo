import { serviceUrl } from '../adsp/directory';
import { postTenantData } from '../adsp/tenantReads';
import type { AuditQuery } from './pagesRequest';

interface StoredAuditEvent {
  id: string;
  tenantId: string;
  occurredAt: string;
  namespace: string;
  action: string;
  severity: string;
  actor?: { id?: string; name?: string; email?: string };
}

export interface AuditRow {
  id: string;
  tenantId: string;
  occurredAt: string;
  namespace: string;
  action: string;
  severity: string;
  actor?: string;
}

export interface AuditPage {
  events: AuditRow[];
  next?: string;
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

// The only place audit events are shaped for AUW, so personal information never leaves the service.
function toAuditRow(event: StoredAuditEvent): AuditRow {
  return {
    id: event.id,
    tenantId: event.tenantId,
    occurredAt: event.occurredAt,
    namespace: event.namespace,
    action: event.action,
    severity: event.severity,
    actor: actorOf(event.action, event.actor),
  };
}

// One request to audit-service for every tenant, newest first, paged by one cursor.
export async function readAcrossTenants(
  token: string,
  tenantIds: string[],
  query: AuditQuery,
  top: number,
  after?: string,
): Promise<AuditPage> {
  const params = new URLSearchParams({ top: String(top) });
  for (const [key, value] of Object.entries(query)) {
    if (value) params.set(key, value);
  }
  if (after) params.set('after', after);
  const data = await postTenantData<{ results?: StoredAuditEvent[]; page?: { next?: string } }>(
    `${serviceUrl('audit-service:v1')}/events/tenants?${params}`,
    { tenantIds },
    token,
  );
  return { events: (data.results ?? []).map(toAuditRow), next: data.page?.next };
}
