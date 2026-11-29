import { Router } from 'express';
import { adspGet, getServiceToken, FEEDBACK_SERVICE_URL } from '../adsp/client';

interface RealFeedbackItem {
  timestamp: string;
  correlationId: string;
  context: { site: string; view: string; includesComment: boolean; includesTechnicalIssue: boolean };
  value: { rating: string; ratingValue: number; comment: string; technicalIssue: string };
}
interface FeedbackResponse {
  feedback: RealFeedbackItem[];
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

  router.get('/', async (req, res) => {
    const { status, minRating, source, top = '50' } = req.query;

    if (source === 'real') {
      try {
        const token = await getServiceToken();
        const params = new URLSearchParams({ top: String(Math.min(parseInt(String(top), 10), 100)) });
        const data = await adspGet<FeedbackResponse>(`${FEEDBACK_SERVICE_URL}/feedback?${params}`, token);

        const items = (data.feedback ?? []).map((f, i) => ({
          id: `real-${i}`,
          tenant: f.context.site ?? '',
          tenantId: '',
          service: f.context.view ?? '',
          rating: f.value.ratingValue ?? 0,
          ratingLabel: f.value.rating ?? '',
          comment: f.value.comment ?? '',
          technicalIssue: f.value.technicalIssue ?? '',
          status: 'new',
          submittedBy: '',
          submittedAt: f.timestamp,
          view: f.context.view ?? '',
          includesComment: f.context.includesComment,
          includesTechnicalIssue: f.context.includesTechnicalIssue,
        }));

        let filtered = items;
        if (minRating) filtered = filtered.filter((f) => f.rating >= parseInt(String(minRating), 10));

        const avg = filtered.length ? (filtered.reduce((s, f) => s + f.rating, 0) / filtered.length).toFixed(1) : '0';

        return res.json({ feedback: filtered, total: filtered.length, averageRating: parseFloat(avg), source: 'real' });
      } catch (err) {
        return res.status(502).json({ error: 'Failed to fetch real feedback', detail: (err as Error).message });
      }
    }

    let items = [...MOCK_FEEDBACK];
    if (status) items = items.filter((f) => f.status === status);
    if (minRating) items = items.filter((f) => f.rating >= parseInt(String(minRating), 10));
    const avgRating = items.length ? (items.reduce((s, f) => s + f.rating, 0) / items.length).toFixed(1) : '0';
    return res.json({ feedback: items, total: items.length, averageRating: parseFloat(avgRating) });
  });

  return router;
}
