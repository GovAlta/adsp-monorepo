import axios from 'axios';
import { serviceUrl } from '../adsp/directory';
import { logger } from '../logger';
import { mapWithLimit } from '../mapWithLimit';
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

const RETRY_DELAY_MS = 1000;

const failureOf = (err: unknown) => {
  const { response, code, message } = err as { response?: { status?: number }; code?: string; message?: string };
  return response?.status ?? code ?? message;
};

const getEvents = (url: string, token: string) =>
  axios.get<{ results?: StoredAuditEvent[]; page?: { next?: string } }>(url, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    timeout: 10_000,
  });

// Reads with axios (node:https), not the built-in fetch: undici before 7.30.4 (Node < 24.24) can crash the process
// when a server closes a response it has paused, and this route reads many large responses at once.
export async function readTenantPage(
  token: string,
  tenant: TenantPageRequest,
  query: AuditQuery,
  top: number,
): Promise<TenantPage> {
  const url = eventsUrl(tenant, query, top);
  try {
    // A 503 means audit-service is briefly not ready, so it gets one more try.
    const { data } = await getEvents(url, token).catch(async (err) => {
      if (failureOf(err) !== 503) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      return getEvents(url, token);
    });
    return { tenantId: tenant.id, status: 'ok', events: (data.results ?? []).map(toAuditRow), next: data.page?.next };
  } catch (err) {
    logger.warn(`Audit events for ${tenant.id} unavailable: ${failureOf(err)}`);
    return { tenantId: tenant.id, status: 'error' };
  }
}

const CONCURRENT_TENANT_READS = 4;

// Four at a time keeps a full load from overwhelming audit-service; reads not yet started are skipped once the
// caller has gone, so a replaced load doesn't keep reading every tenant.
export function readPages(
  token: string,
  tenants: TenantPageRequest[],
  query: AuditQuery,
  top: number,
  callerGone: () => boolean,
): Promise<TenantPage[]> {
  return mapWithLimit(tenants, CONCURRENT_TENANT_READS, (tenant) =>
    callerGone()
      ? Promise.resolve<TenantPage>({ tenantId: tenant.id, status: 'error' })
      : readTenantPage(token, tenant, query, top),
  );
}
