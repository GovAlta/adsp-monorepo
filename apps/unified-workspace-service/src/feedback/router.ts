import { Router } from 'express';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';

interface RealFeedbackItem {
  timestamp: string;
  correlationId: string;
  context: { site: string; view: string; includesComment: boolean; includesTechnicalIssue: boolean };
  value: { rating: string; ratingValue: number; comment: string; technicalIssue: string };
}
interface FeedbackResponse {
  feedback: RealFeedbackItem[];
}
interface TenantResult {
  id: string;
  name: string;
  realm: string;
}
interface TenantsResponse {
  results: TenantResult[];
}

const MOCK_FEEDBACK = [
  {
    id: 'f1',
    tenant: 'Health Link Alberta',
    tenantId: 'health-link',
    service: 'form-service',
    rating: 5,
    comment: 'Excellent form builder, very intuitive and reliable.',
    status: 'reviewed',
    submittedBy: 'john.smith@gov.ab.ca',
    submittedAt: '2024-11-15T10:00:00Z',
  },
  {
    id: 'f2',
    tenant: 'Municipal Connect',
    tenantId: 'municipal-connect',
    service: 'notification-service',
    rating: 3,
    comment: 'Notifications sometimes delayed by up to 10 minutes.',
    status: 'pending',
    submittedBy: 'admin@municipal.ab.ca',
    submittedAt: '2024-11-18T14:30:00Z',
  },
  {
    id: 'f3',
    tenant: 'Land Titles',
    tenantId: 'land-titles',
    service: 'pdf-service',
    rating: 4,
    comment: 'PDF generation is fast but template options are limited.',
    status: 'reviewed',
    submittedBy: 'sarah.jones@gov.ab.ca',
    submittedAt: '2024-11-20T09:15:00Z',
  },
  {
    id: 'f4',
    tenant: 'Revenue Services',
    tenantId: 'revenue-services',
    service: 'file-service',
    rating: 2,
    comment: 'File upload size limit too restrictive for large documents.',
    status: 'actioned',
    submittedBy: 'mike.chen@gov.ab.ca',
    submittedAt: '2024-11-22T16:45:00Z',
  },
];

export function createFeedbackRouter(): Router {
  const router = Router();

  // GET /api/tenants/list — lightweight tenant list for feedback filter dropdowns
  router.get('/tenants', async (_req, res) => {
    try {
      const token = await getServiceToken();
      const data = await adspGet<TenantsResponse>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
      const tenants = data.results.map((t) => ({ id: t.id, name: t.name, realm: t.realm }));
      return res.json({ tenants });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to load tenants', detail: (err as Error).message });
    }
  });

  router.get('/', async (req, res) => {
    // tenantRealm = realm UUID of the selected tenant; site = registered site filter
    const { status, minRating, tenantRealm, site, source, top = '200' } = req.query;

    if (source === 'real') {
      try {
        const token = await getServiceToken();

        // Build feedback query params — scope to tenant when one is selected
        const params = new URLSearchParams({ top: String(Math.min(parseInt(String(top), 10), 500)) });
        if (tenantRealm && tenantRealm !== 'all') {
          // Look up the tenant's full URN so feedback service can scope the response
          const tenantsData = await adspGet<TenantsResponse>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
          const t = tenantsData.results.find((r) => r.realm === String(tenantRealm));
          if (t) params.set('tenantId', t.id);
        }

        const data = await adspGet<FeedbackResponse>(`${serviceUrl('feedback-service:v1')}/feedback?${params}`, token);

        const items = (data.feedback ?? []).map((f, i) => ({
          id: `real-${i}`,
          site: f.context.site ?? '',
          view: f.context.view ?? '',
          rating: f.value.ratingValue ?? 0,
          ratingLabel: f.value.rating ?? '',
          comment: f.value.comment ?? '',
          technicalIssue: f.value.technicalIssue ?? '',
          status: 'new',
          submittedBy: '',
          submittedAt: f.timestamp,
          includesComment: f.context.includesComment,
          includesTechnicalIssue: f.context.includesTechnicalIssue,
        }));

        // Sites available within the current tenant scope (for secondary filter)
        const availableSites = [...new Set(items.map((f) => f.site).filter(Boolean))].sort();

        let filtered = items;
        if (site && site !== 'all') filtered = filtered.filter((f) => f.site === String(site));
        if (minRating) filtered = filtered.filter((f) => f.rating >= parseInt(String(minRating), 10));

        const avg = filtered.length ? (filtered.reduce((s, f) => s + f.rating, 0) / filtered.length).toFixed(1) : '0';

        return res.json({
          feedback: filtered,
          total: filtered.length,
          averageRating: parseFloat(avg),
          availableSites,
          source: 'real',
        });
      } catch (err) {
        return res.status(502).json({ error: 'Failed to fetch real feedback', detail: (err as Error).message });
      }
    }

    let items = [...MOCK_FEEDBACK];
    if (status) items = items.filter((f) => f.status === status);
    if (minRating) items = items.filter((f) => f.rating >= parseInt(String(minRating), 10));
    const avgRating = items.length ? (items.reduce((s, f) => s + f.rating, 0) / items.length).toFixed(1) : '0';
    return res.json({ feedback: items, total: items.length, averageRating: parseFloat(avgRating), availableSites: [] });
  });

  return router;
}
