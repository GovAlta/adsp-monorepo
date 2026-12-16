import { Router } from 'express';
import { refuseMissingRole, resolveTenantScope, VALUE_READER } from '../access';
import { serviceUrl } from '../adsp/directory';
import { findTenant, listTenants } from '../adsp/tenants';
import type { RecordTenantAccess } from '../audit';

interface ValueEventRecord {
  timestamp: string;
  correlationId?: string;
  context?: {
    name?: string;
    namespace?: string;
    trace?: string;
    definitionId?: string;
  };
  value?: {
    payload?: Record<string, unknown>;
  };
}

interface ValueServiceResponse {
  'event-service'?: {
    event?: ValueEventRecord[];
  };
  page?: {
    after?: string;
    next?: string;
    size?: number;
  };
}

export function createEventsRouter(recordAccess: RecordTenantAccess): Router {
  const router = Router();

  router.get('/tenants', async (req, res) => {
    try {
      const scope = await resolveTenantScope(req.user, VALUE_READER);
      const tenants = (await listTenants()).filter((tenant) => scope.allows(tenant));
      if (tenants.length === 0) {
        return refuseMissingRole(res, VALUE_READER);
      }
      return res.json({ tenants: tenants.map(({ id, name, realm }) => ({ id, name, realm })) });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to load tenants', detail: (err as Error).message });
    }
  });

  router.get('/', async (req, res) => {
    const { tenant, from, to, top = '50', after } = req.query;

    if (!tenant) {
      return res.status(400).json({ error: 'tenant query param required' });
    }

    // Use the user's own session token for value service calls so the platform
    // operator's identity is forwarded — the service account token (client credentials)
    // does not have cross-tenant read access on the value service.
    const userToken = req.user?.token?.bearer;
    if (!userToken) {
      return res.status(401).json({ error: 'authentication required' });
    }

    try {
      const t = await findTenant(String(tenant));
      if (!t) {
        return res.status(404).json({ error: 'Tenant not found' });
      }
      const scope = await resolveTenantScope(req.user, VALUE_READER);
      if (!scope.allows(t)) {
        return refuseMissingRole(res, VALUE_READER);
      }

      const now = new Date();
      const defaultFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const timestampMin = from ? new Date(String(from)).toISOString() : defaultFrom.toISOString();
      const timestampMax = to ? new Date(String(to)).toISOString() : now.toISOString();
      const topN = Math.min(parseInt(String(top), 10) || 50, 1000);

      const params = new URLSearchParams({
        tenantId: t.id,
        timestampMin,
        timestampMax,
        top: String(topN),
        order: 'desc',
      });
      if (after) params.set('after', String(after));

      const fetchRes = await fetch(`${serviceUrl('value-service')}/value/v1/event-service/values/event?${params}`, {
        headers: { Authorization: `Bearer ${userToken}` },
        signal: AbortSignal.timeout(15_000),
      });

      if (!fetchRes.ok) {
        const text = await fetchRes.text().catch(() => '');
        return res.status(fetchRes.status >= 500 ? 502 : fetchRes.status).json({
          error: `Value service returned HTTP ${fetchRes.status}`,
          detail: text.substring(0, 200),
        });
      }

      const data = (await fetchRes.json()) as ValueServiceResponse;
      const rawEvents = data?.['event-service']?.event ?? [];
      recordAccess(req.user, { tenantId: t.id, page: 'event-logs', status: 'success', recordCount: rawEvents.length });

      const events = rawEvents.map((e, idx) => ({
        id: e.correlationId ? `${e.correlationId}-${idx}` : `evt-${idx}`,
        timestamp: e.timestamp,
        namespace: e.context?.namespace ?? '',
        name: e.context?.name ?? '',
        correlationId: e.correlationId ?? null,
        trace: e.context?.trace ?? null,
        definitionId: e.context?.definitionId ?? null,
        payload: e.value?.payload ?? null,
      }));

      return res.json({
        events,
        page: data.page ?? { after: null, next: null, size: events.length },
        total: events.length,
      });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to fetch events', detail: (err as Error).message });
    }
  });

  return router;
}
