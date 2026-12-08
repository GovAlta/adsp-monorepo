import { Router } from 'express';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';

interface TenantResult {
  id: string;
  name: string;
  realm: string;
}
interface TenantsResponse {
  results: TenantResult[];
}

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

export function createEventsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { tenant, from, to, top = '50', after } = req.query;

    if (!tenant) {
      return res.status(400).json({ error: 'tenant query param required' });
    }

    // Use the user's own session token for value service calls so the platform
    // operator's identity is forwarded — the service account token (client credentials)
    // does not have cross-tenant read access on the value service.
    const userToken = req.session?.accessToken;
    if (!userToken) {
      return res.status(401).json({ error: 'authentication required' });
    }

    try {
      // Use service token only for tenant lookup (tenant service allows platform service accounts)
      const svcToken = await getServiceToken();
      const tenantsData = await adspGet<TenantsResponse>(`${serviceUrl('tenant-service:v2')}/tenants`, svcToken);
      const t = tenantsData.results.find((r) => r.realm === String(tenant) || r.id === String(tenant));
      if (!t) {
        return res.status(404).json({ error: 'Tenant not found' });
      }

      const now = new Date();
      const defaultFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const timestampMin = from ? new Date(String(from)).toISOString() : defaultFrom.toISOString();
      const timestampMax = to ? new Date(String(to)).toISOString() : now.toISOString();
      const topN = Math.min(parseInt(String(top), 10) || 50, 1000);

      // Value service scopes by tenant via the JWT issuer. With the user's platform token,
      // pass the tenant's realm UUID as `tenantId` so the value service applies tenant scope.
      const params = new URLSearchParams({
        tenantId: t.realm,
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
