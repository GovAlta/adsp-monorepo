import { Router } from 'express';
import { FEEDBACK_READER, refuseMissingRole, resolveTenantScope } from '../access';
import { adspGet, getServiceToken } from '../adsp/client';
import { serviceUrl } from '../adsp/directory';
import { findTenant } from '../adsp/tenants';
import type { RecordTenantAccess } from '../audit';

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

export function createFeedbackRouter(recordAccess: RecordTenantAccess): Router {
  const router = Router();

  // GET /api/tenants/list — lightweight tenant list for feedback filter dropdowns
  router.get('/tenants', async (req, res) => {
    try {
      const token = await getServiceToken();
      const data = await adspGet<TenantsResponse>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
      const scope = await resolveTenantScope(req.user, FEEDBACK_READER);
      const tenants = data.results
        .filter((t) => scope.allows(t))
        .map((t) => ({ id: t.id, name: t.name, realm: t.realm }));
      if (tenants.length === 0) {
        return refuseMissingRole(res, FEEDBACK_READER);
      }
      return res.json({ tenants });
    } catch (err) {
      return res.status(502).json({ error: 'Failed to load tenants', detail: (err as Error).message });
    }
  });

  router.get('/', async (req, res) => {
    // tenantRealm = realm UUID of the selected tenant; site = registered site filter
    const { status, minRating, tenantRealm, site, source, top = '200' } = req.query;

    if (source === 'real') {
      if (!tenantRealm || tenantRealm === 'all') {
        return res.status(400).json({ error: 'tenantRealm query param required' });
      }
      try {
        const tenant = await findTenant(String(tenantRealm));
        if (!tenant) {
          return res.status(404).json({ error: 'Tenant not found' });
        }
        const scope = await resolveTenantScope(req.user, FEEDBACK_READER);
        if (!scope.allows(tenant)) {
          return refuseMissingRole(res, FEEDBACK_READER);
        }
        const token = await getServiceToken();
        const params = new URLSearchParams({
          top: String(Math.min(parseInt(String(top), 10), 500)),
          tenantId: tenant.id,
        });
        const data = await adspGet<FeedbackResponse>(`${serviceUrl('feedback-service:v1')}/feedback?${params}`, token);
        recordAccess(req.user, {
          tenantId: tenant.id,
          page: 'feedback',
          status: 'success',
          recordCount: data.feedback?.length ?? 0,
        });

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
