import { Router } from 'express';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';

interface NotificationType {
  id: string;
  name: string;
  description?: string;
  channels?: string[];
}
interface TenantResult {
  id: string;
  name: string;
  realm: string;
}
interface TenantsResponse {
  results: TenantResult[];
}

const MOCK_SUBSCRIPTIONS = [
  {
    id: 's1',
    tenant: 'Health Link Alberta',
    tenantId: 'health-link',
    type: 'form-submitted',
    channel: 'email',
    address: 'alerts@healthlink.ab.ca',
    active: true,
    createdAt: '2024-01-10T00:00:00Z',
  },
  {
    id: 's2',
    tenant: 'Health Link Alberta',
    tenantId: 'health-link',
    type: 'file-uploaded',
    channel: 'push',
    address: 'wss://push.adsp.alberta.ca',
    active: true,
    createdAt: '2024-02-15T00:00:00Z',
  },
  {
    id: 's3',
    tenant: 'Municipal Connect',
    tenantId: 'municipal-connect',
    type: 'status-change',
    channel: 'email',
    address: 'ops@municipal.ab.ca',
    active: false,
    createdAt: '2023-11-20T00:00:00Z',
  },
  {
    id: 's4',
    tenant: 'Land Titles',
    tenantId: 'land-titles',
    type: 'payment-received',
    channel: 'slack',
    address: '#land-titles-ops',
    active: true,
    createdAt: '2024-03-01T00:00:00Z',
  },
  {
    id: 's5',
    tenant: 'Revenue Services',
    tenantId: 'revenue-services',
    type: 'form-submitted',
    channel: 'email',
    address: 'revenue-alerts@gov.ab.ca',
    active: true,
    createdAt: '2024-01-25T00:00:00Z',
  },
];

export function createSubscriptionsRouter(): Router {
  const router = Router();

  // GET /api/subscriptions/types — aggregate notification types across tenants with tenant + category info
  router.get('/types', async (_req, res) => {
    try {
      const token = await getServiceToken();
      const tenantsData = await adspGet<{ results: TenantResult[] }>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
      const tenants = tenantsData.results.slice(0, 12);

      // Collect all types per tenant (not deduplicated)
      const rawRows: Array<NotificationType & { tenantName: string; tenantRealm: string }> = [];
      await Promise.allSettled(
        tenants.map(async (t) => {
          try {
            const data = await adspGet<NotificationType[] | { results?: NotificationType[] }>(
              `${serviceUrl('notification-service:v1')}/types?tenantId=${encodeURIComponent(t.id)}&top=50`,
              token,
            );
            const list = Array.isArray(data) ? data : (data.results ?? []);
            for (const nt of list) {
              rawRows.push({ ...nt, tenantName: t.name, tenantRealm: t.realm });
            }
          } catch {
            // A tenant whose types can't be read is left out of the list.
          }
        }),
      );

      // Count how many distinct tenants each base type ID appears in
      const typeIdTenantCount = new Map<string, number>();
      for (const row of rawRows) {
        typeIdTenantCount.set(row.id, (typeIdTenantCount.get(row.id) ?? 0) + 1);
      }

      // Deduplicate per tenant+type pair, adding category
      const seen = new Set<string>();
      const types = rawRows
        .filter((row) => {
          const key = `${row.tenantRealm}:${row.id}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map((row) => ({
          id: `${row.tenantRealm}:${row.id}`,
          name: row.name,
          description: row.description,
          channels: row.channels,
          tenantName: row.tenantName,
          tenantRealm: row.tenantRealm,
          // Core = same base type ID appears in 2+ tenants (platform-registered)
          typeCategory: (typeIdTenantCount.get(row.id) ?? 1) >= 2 ? 'core' : 'custom',
        }));

      return res.json({ types });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to fetch notification types', detail: (err as Error).message });
    }
  });

  router.get('/', async (req, res) => {
    const { channel, active, source } = req.query;

    if (source === 'real') {
      try {
        const token = await getServiceToken();
        // Get real tenants, then query notification types per tenant
        const tenantsData = await adspGet<TenantsResponse>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
        const tenants = tenantsData.results.slice(0, 8);

        const rows: object[] = [];
        await Promise.allSettled(
          tenants.map(async (t) => {
            const tenantUrn = t.id;
            try {
              const types = await adspGet<NotificationType[]>(
                `${serviceUrl('notification-service:v1')}/types?tenantId=${encodeURIComponent(tenantUrn)}&top=20`,
                token,
              );
              for (const nt of Array.isArray(types) ? types : []) {
                rows.push({
                  id: `${t.realm}-${nt.id}`,
                  tenant: t.name,
                  tenantId: t.realm,
                  type: nt.id,
                  typeName: nt.name,
                  channel: nt.channels?.[0] ?? 'email',
                  address: '',
                  active: true,
                });
              }
            } catch {
              // skip tenants where notification service call fails
            }
          }),
        );

        return res.json({
          subscriptions: rows,
          total: rows.length,
          source: 'real',
          summary: {
            total: rows.length,
            active: rows.length,
            byChannel: { email: 0, push: 0, slack: 0 },
          },
        });
      } catch (err) {
        return res.status(502).json({ error: 'Failed to fetch real subscriptions', detail: (err as Error).message });
      }
    }

    let subs = [...MOCK_SUBSCRIPTIONS];
    if (channel) subs = subs.filter((s) => s.channel === channel);
    if (active !== undefined) subs = subs.filter((s) => s.active === (active === 'true'));
    return res.json({
      subscriptions: subs,
      total: subs.length,
      summary: {
        total: MOCK_SUBSCRIPTIONS.length,
        active: MOCK_SUBSCRIPTIONS.filter((s) => s.active).length,
        byChannel: {
          email: MOCK_SUBSCRIPTIONS.filter((s) => s.channel === 'email').length,
          push: MOCK_SUBSCRIPTIONS.filter((s) => s.channel === 'push').length,
          slack: MOCK_SUBSCRIPTIONS.filter((s) => s.channel === 'slack').length,
        },
      },
    });
  });

  return router;
}
