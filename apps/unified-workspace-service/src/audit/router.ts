import { Router } from 'express';
import { AUDIT_READER, refuseMissingRole, resolveTenantScope } from '../access';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';
import type { RecordTenantAccess } from '../audit';
// adspGet is used for the tenant list; audit events use raw fetch to capture 403 responses

interface AuditEvent {
  id: string;
  namespace: string;
  occurredAt: string;
  action: string;
  category: string;
  status: string;
  severity: string;
  actor: { id: string; type: string };
}
interface AuditResponse {
  results: AuditEvent[];
}
interface TenantResult {
  id: string;
  name: string;
  realm: string;
}
interface TenantsResponse {
  results: TenantResult[];
}

const MOCK_EVENTS = [
  {
    id: '1',
    tenant: 'health-link',
    tenantName: 'Health Link Alberta',
    actor: 'john.smith@gov.ab.ca',
    service: 'form-service',
    action: 'form:definition-created',
    level: 'info',
    timestamp: new Date(Date.now() - 5 * 60000).toISOString(),
  },
  {
    id: '2',
    tenant: 'land-titles',
    tenantName: 'Land Titles',
    actor: 'sarah.jones@gov.ab.ca',
    service: 'file-service',
    action: 'file:uploaded',
    level: 'info',
    timestamp: new Date(Date.now() - 15 * 60000).toISOString(),
  },
  {
    id: '3',
    tenant: 'municipal-connect',
    tenantName: 'Municipal Connect',
    actor: 'admin@municipal.ab.ca',
    service: 'notification-service',
    action: 'notification:failed',
    level: 'warn',
    timestamp: new Date(Date.now() - 30 * 60000).toISOString(),
  },
  {
    id: '4',
    tenant: 'health-link',
    tenantName: 'Health Link Alberta',
    actor: 'jane.doe@gov.ab.ca',
    service: 'pdf-service',
    action: 'pdf:generated',
    level: 'info',
    timestamp: new Date(Date.now() - 45 * 60000).toISOString(),
  },
  {
    id: '5',
    tenant: 'revenue-services',
    tenantName: 'Revenue Services',
    actor: 'mike.chen@gov.ab.ca',
    service: 'form-service',
    action: 'form:submission-received',
    level: 'info',
    timestamp: new Date(Date.now() - 60 * 60000).toISOString(),
  },
  {
    id: '6',
    tenant: 'municipal-connect',
    tenantName: 'Municipal Connect',
    actor: 'admin@municipal.ab.ca',
    service: 'status-service',
    action: 'application:status-changed',
    level: 'error',
    timestamp: new Date(Date.now() - 3 * 3600000).toISOString(),
  },
];

export function createAuditRouter(recordAccess: RecordTenantAccess): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { search, level, tenant, source, namespace, top = '50', from, to } = req.query;

    if (source === 'real') {
      try {
        const token = await getServiceToken();
        const tenantsData = await adspGet<TenantsResponse>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
        const scope = await resolveTenantScope(req.user, AUDIT_READER);
        const allTenants = tenantsData.results.filter((t) => scope.allows(t));
        if (allTenants.length === 0) {
          return refuseMissingRole(res, AUDIT_READER);
        }

        const targetTenants =
          tenant && tenant !== 'all'
            ? allTenants.filter((t) => t.realm === tenant || t.id === tenant)
            : allTenants.slice(0, 5);

        const rows: object[] = [];
        let permissionDenied = false;
        await Promise.allSettled(
          targetTenants.map(async (t) => {
            const params = new URLSearchParams({
              tenantId: t.id,
              top: String(parseInt(String(top), 10)),
            });
            if (namespace) params.set('namespace', String(namespace));
            if (from) params.set('after', new Date(String(from)).toISOString());
            if (to) params.set('before', new Date(String(to)).toISOString());
            try {
              const fetchRes = await fetch(`${serviceUrl('audit-service:v1')}/events?${params}`, {
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(10_000),
              });
              if (fetchRes.status === 403) {
                permissionDenied = true;
                return;
              }
              if (!fetchRes.ok) return;
              const data = (await fetchRes.json()) as AuditResponse;
              recordAccess(req.user, {
                tenantId: t.id,
                page: 'audit-log',
                status: 'success',
                recordCount: data.results?.length ?? 0,
              });
              for (const e of data.results ?? []) {
                const lvl =
                  e.severity === 'critical' || e.status === 'failure'
                    ? 'error'
                    : e.severity === 'warn' || e.severity === 'warning'
                      ? 'warn'
                      : 'info';
                rows.push({
                  id: e.id,
                  tenant: t.realm,
                  tenantName: t.name,
                  actor: e.actor?.id ?? 'system',
                  service: e.namespace,
                  action: e.action,
                  level: lvl,
                  severity: e.severity,
                  status: e.status,
                  category: e.category,
                  timestamp: e.occurredAt,
                });
              }
            } catch {
              // skip tenants where audit call fails
            }
          }),
        );

        if (permissionDenied && rows.length === 0) {
          return res.status(403).json({
            error: 'Access denied: your account does not have the audit-reader role for this tenant.',
          });
        }

        rows.sort(
          (a, b) =>
            new Date((b as { timestamp: string }).timestamp).getTime() -
            new Date((a as { timestamp: string }).timestamp).getTime(),
        );

        type Row = { level: string; action: string; actor: string; tenantName: string; service: string };
        let filtered = rows as Row[];
        if (search) {
          const q = String(search).toLowerCase();
          filtered = filtered.filter(
            (e) =>
              e.action.toLowerCase().includes(q) ||
              e.actor.toLowerCase().includes(q) ||
              e.tenantName.toLowerCase().includes(q) ||
              e.service.toLowerCase().includes(q),
          );
        }
        if (level && level !== 'all') filtered = filtered.filter((e) => e.level === level);

        return res.json({
          events: filtered.slice(0, parseInt(String(top), 10)),
          total: filtered.length,
          tenants: allTenants.map((t) => ({ id: t.id, realm: t.realm, name: t.name })),
          source: 'real',
        });
      } catch (err) {
        return res.status(502).json({ error: 'Failed to fetch real audit events', detail: (err as Error).message });
      }
    }

    let events = [...MOCK_EVENTS];
    if (search) events = events.filter((e) => e.action.includes(String(search)) || e.actor.includes(String(search)));
    if (level && level !== 'all') events = events.filter((e) => e.level === level);
    if (tenant) events = events.filter((e) => e.tenant === tenant);
    return res.json({ events, total: events.length, tenants: [] });
  });

  return router;
}
