import { Router } from 'express';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';

interface TenantResult {
  id: string;
  name: string;
  realm: string;
}

type Preset = 'last7Days' | 'last30Days' | 'last90Days' | 'last12Months';

function dateRange(preset: Preset): { from: string; to: string } {
  const to = new Date();
  const from = new Date();
  if (preset === 'last7Days') from.setDate(from.getDate() - 7);
  else if (preset === 'last30Days') from.setDate(from.getDate() - 30);
  else if (preset === 'last90Days') from.setDate(from.getDate() - 90);
  else from.setFullYear(from.getFullYear() - 1);
  return {
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  };
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().substring(0, 10);
}

// Value-service serves buckets starting before an exclusive max, so to needs the next midnight.
function timestampMaxExclusive(to: string): string {
  return `${addDays(to, 1)}T00:00:00.000Z`;
}

interface MetricIntervalValue {
  sum?: string | number;
  count?: string | number;
  max?: string | number;
}

interface MetricResult {
  name: string;
  values: MetricIntervalValue[];
}

type EventMetrics = Record<string, MetricResult>;

function toNum(v: string | number | undefined): number {
  if (v === undefined || v === null) return 0;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function sumMetric(m: EventMetrics, name: string): number {
  return (m[name]?.values ?? []).reduce((acc, r) => acc + toNum(r.sum), 0);
}

function maxMetric(m: EventMetrics, name: string): number {
  return (m[name]?.values ?? []).reduce((acc, r) => Math.max(acc, toNum(r.max)), 0);
}

function avgMetric(m: EventMetrics, name: string): number {
  const values = m[name]?.values ?? [];
  let sum = 0;
  let count = 0;
  for (const r of values) {
    sum += toNum(r.sum);
    count += toNum(r.count);
  }
  return count === 0 ? 0 : Math.round((sum / count) * 10) / 10;
}

async function readMetrics(token: string, tenantId: string, from: string, to: string): Promise<EventMetrics> {
  const metrics: EventMetrics = {};
  let after: string | undefined;
  const seen = new Set<string>();

  for (;;) {
    const params = new URLSearchParams({
      interval: 'daily',
      top: '400',
      criteria: JSON.stringify({
        metricLike: 'pdf-service',
        intervalMin: `${from}T00:00:00.000Z`,
        intervalMax: timestampMaxExclusive(to),
      }),
      tenantId,
    });
    if (after) params.set('after', after);

    type RawPage = { page?: { next?: string } } & Record<string, unknown>;
    const data = await adspGet<RawPage>(
      `${serviceUrl('value-service')}/value/v1/event-service/values/event/metrics?${params}`,
      token,
    );

    let appended = false;
    for (const [key, val] of Object.entries(data)) {
      if (key === 'page' || !val || typeof val !== 'object' || !('values' in val)) continue;
      const mr = val as MetricResult;
      if (!mr.values?.length) continue;
      appended = true;
      if (!metrics[key]) {
        metrics[key] = { name: mr.name ?? key, values: [...mr.values] };
      } else {
        metrics[key].values.push(...mr.values);
      }
    }

    if (!appended) break;
    const next = (data.page as { next?: string } | undefined)?.next;
    if (!next || seen.has(next)) break;
    seen.add(next);
    after = next;
  }

  return metrics;
}

async function countDistinctTemplates(token: string, tenantId: string, from: string, to: string): Promise<number> {
  try {
    const params = new URLSearchParams({
      namespace: 'pdf-service',
      contextKey: 'templateId',
      names: 'pdf-generation-queued,pdf-generated,pdf-generation-failed',
      intervalMin: `${from}T00:00:00.000Z`,
      intervalMax: timestampMaxExclusive(to),
      tenantId,
    });
    const data = await adspGet<{ count?: number }>(
      `${serviceUrl('value-service')}/value/v1/event-resources/distinct-count?${params}`,
      token,
    );
    return data.count ?? 0;
  } catch {
    return 0;
  }
}

interface PdfSummaryData {
  pdfRequested: number;
  pdfGenerated: number;
  pdfFailed: number;
  unreconciled: number;
  generationDuration: number;
  generationDurationMax: number;
  templatesUsed: number;
}

interface PdfRow {
  tenantId: string;
  tenantName: string;
  tenantRealm: string;
  period: { from: string; to: string };
  data: PdfSummaryData;
}

export function createReportsRouter(): Router {
  const router = Router();

  router.get('/tenants', async (_req, res) => {
    try {
      const token = await getServiceToken();
      const data = await adspGet<{ results: TenantResult[] }>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
      return res.json({
        tenants: data.results.map((t) => ({ id: t.id, name: t.name, realm: t.realm })),
      });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to fetch tenants', detail: (err as Error).message });
    }
  });

  router.get('/pdf', async (req, res) => {
    try {
      const token = await getServiceToken();

      const presetParam = (req.query['preset'] as string) || 'last30Days';
      const knownPresets: Preset[] = ['last7Days', 'last30Days', 'last90Days', 'last12Months'];
      const isPreset = knownPresets.includes(presetParam as Preset);

      let from = req.query['from'] as string | undefined;
      let to = req.query['to'] as string | undefined;
      if (!from || !to) {
        const range = dateRange(isPreset ? (presetParam as Preset) : 'last30Days');
        from = from ?? range.from;
        to = to ?? range.to;
      }

      const tenantIdsParam = req.query['tenantIds'] as string | undefined;
      const tenantsData = await adspGet<{ results: TenantResult[] }>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
      const allTenants = tenantsData.results;

      let selectedTenants: TenantResult[];
      if (!tenantIdsParam || tenantIdsParam === 'all') {
        selectedTenants = allTenants;
      } else {
        const ids = new Set(tenantIdsParam.split(',').map((s) => s.trim()));
        selectedTenants = allTenants.filter((t) => ids.has(t.id) || ids.has(t.realm));
      }

      const settled = await Promise.allSettled(
        selectedTenants.map(async (t): Promise<PdfRow> => {
          const [metrics, templatesUsed] = await Promise.all([
            readMetrics(token, t.id, from!, to!),
            countDistinctTemplates(token, t.id, from!, to!),
          ]);

          const pdfRequested = sumMetric(metrics, 'pdf-service:pdf-generation-queued:count');
          const pdfGenerated = sumMetric(metrics, 'pdf-service:pdf-generated:count');
          const pdfFailed = sumMetric(metrics, 'pdf-service:pdf-generation-failed:count');

          return {
            tenantId: t.id,
            tenantName: t.name,
            tenantRealm: t.realm,
            period: { from: from!, to: to! },
            data: {
              pdfRequested,
              pdfGenerated,
              pdfFailed,
              unreconciled: Math.max(pdfRequested - pdfGenerated, 0),
              generationDuration: avgMetric(metrics, 'pdf-service:pdf-generation:duration'),
              generationDurationMax: maxMetric(metrics, 'pdf-service:pdf-generation:duration'),
              templatesUsed,
            },
          };
        }),
      );

      const rows = settled
        .filter((r): r is PromiseFulfilledResult<PdfRow> => r.status === 'fulfilled')
        .map((r) => r.value);
      const errors = settled
        .map((r, i) =>
          r.status === 'rejected' ? { tenant: selectedTenants[i]?.name, error: (r.reason as Error).message } : null,
        )
        .filter(Boolean);

      return res.json({
        rows,
        errors,
        period: { from, to, preset: presetParam },
        tenantCount: selectedTenants.length,
        successCount: rows.length,
      });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to fetch PDF reports', detail: (err as Error).message });
    }
  });

  return router;
}
