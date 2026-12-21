import { Router } from 'express';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';

interface TenantResult {
  id: string;
  name: string;
  realm: string;
}

type ServiceKey =
  | 'form'
  | 'file'
  | 'notification'
  | 'configuration'
  | 'event'
  | 'value'
  | 'access'
  | 'status'
  | 'feedback';
type ServiceChecks = Record<ServiceKey, boolean>;

async function checkService(url: string, token: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as Record<string, unknown>;
    // Check common response shapes for non-empty results
    if (Array.isArray(data)) return (data as unknown[]).length > 0;
    for (const key of ['results', 'feedback', 'types', 'forms', 'applications', 'sites', 'definitions']) {
      const val = data[key];
      if (Array.isArray(val)) return val.length > 0;
    }
    return Object.keys(data).length > 0;
  } catch {
    return false;
  }
}

interface AdoptionCache {
  rows: Array<{ tenantId: string; tenantName: string; realm: string; services: ServiceChecks; total: number }>;
  tenantCount: number;
  fetchedAt: number;
}

const ADOPTION_TTL = 24 * 60 * 60 * 1000;
let adoptionCache: AdoptionCache | null = null;
let adoptionInflight: Promise<AdoptionCache> | null = null;

async function fetchAdoptionData(): Promise<AdoptionCache> {
  const token = await getServiceToken();
  const tenantsData = await adspGet<{ results: TenantResult[] }>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
  const tenants = tenantsData.results;

  const rows = await Promise.all(
    tenants.map(async (t) => {
      const urn = encodeURIComponent(t.id);
      const [form, file, notification, configuration, event, status, feedback] = await Promise.all([
        checkService(
          `${serviceUrl('configuration-service')}/configuration/v2/configuration/form-service?tenantId=${urn}&top=1`,
          token,
        ),
        checkService(`${serviceUrl('file-service')}/file/v1/types?tenantId=${urn}&top=1`, token),
        checkService(`${serviceUrl('notification-service:v1')}/types?tenantId=${urn}&top=1`, token),
        checkService(`${serviceUrl('configuration-service')}/configuration/v2/configuration?tenantId=${urn}&top=1`, token),
        checkService(`${serviceUrl('event-service')}/event/v1/definitions?tenantId=${urn}&top=1`, token),
        checkService(`${serviceUrl('status-service')}/status/v1/applications?tenantId=${urn}&top=1`, token),
        checkService(`${serviceUrl('feedback-service:v1')}/feedback?tenantId=${urn}&top=1`, token),
      ]);

      const access = true;
      const value = event;

      const services: ServiceChecks = {
        form,
        file,
        notification,
        configuration,
        event,
        value,
        access,
        status,
        feedback,
      };
      const total = Object.values(services).filter(Boolean).length;

      return { tenantId: t.id, tenantName: t.name, realm: t.realm, services, total };
    }),
  );

  return { rows, tenantCount: tenants.length, fetchedAt: Date.now() };
}

export function createServicesRouter(): Router {
  const router = Router();

  router.get('/adoption', async (req, res) => {
    try {
      const force = req.query['force'] === 'true';

      if (!force && adoptionCache && Date.now() - adoptionCache.fetchedAt < ADOPTION_TTL) {
        return res.json({
          rows: adoptionCache.rows,
          tenantCount: adoptionCache.tenantCount,
          cached: true,
          cachedAt: adoptionCache.fetchedAt,
        });
      }

      // Force-refresh: clear cache so the new fetch replaces it
      if (force) {
        adoptionCache = null;
        adoptionInflight = null;
      }

      if (!adoptionInflight) {
        adoptionInflight = fetchAdoptionData()
          .then((data) => {
            adoptionCache = data;
            return data;
          })
          .finally(() => {
            adoptionInflight = null;
          });
      }

      const data = await adoptionInflight;
      return res.json({ rows: data.rows, tenantCount: data.tenantCount, cached: false, cachedAt: data.fetchedAt });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to fetch service adoption', detail: (err as Error).message });
    }
  });

  return router;
}
