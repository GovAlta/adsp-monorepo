import { CONCURRENT_TENANT_READS, inAdminBatches, mapWithLimit } from '../auditLog/sources';
import type { LogPage, TenantPageRequest } from '../auditLog/types';
import { apiFetch, tenantFetch } from '../tokenHandler';
import type { FeedbackQuery, FeedbackRow, FeedbackSource } from './types';

interface StoredFeedback {
  timestamp: string;
  context: { site: string; view: string };
  value: { rating: string; ratingValue: number; comment?: string; technicalIssue?: string };
}

type AdminPage =
  | { tenantId: string; status: 'ok'; feedback?: Array<Omit<FeedbackRow, 'tenantId'>>; next?: string }
  | { tenantId: string; status: 'error' };

// Only these fields are kept; the correlation ID can be an app's own record ID. Feedback has no ID, so a row is named
// by the page it came from and its place on that page, as the workspace service names them.
const toFeedbackRow = (tenantId: string, page: string, index: number, entry: StoredFeedback): FeedbackRow => ({
  id: `${page}:${index}`,
  tenantId,
  occurredAt: entry.timestamp,
  site: entry.context.site,
  view: entry.context.view,
  rating: entry.value.rating,
  ratingValue: entry.value.ratingValue,
  comment: entry.value.comment ?? '',
  technicalIssue: entry.value.technicalIssue ?? '',
});

function feedbackPath({ occurredFrom, occurredTo, site }: FeedbackQuery, top: number, after?: string): string {
  const params = new URLSearchParams({ start: occurredFrom, end: occurredTo });
  if (site) params.set('site', site);
  params.set('top', String(top));
  if (after) params.set('after', after);
  return `/feedback/v1/feedback?${params}`;
}

export const tenantTokenFeedbackSource: FeedbackSource = (requests, query, top, signal) =>
  mapWithLimit(requests, CONCURRENT_TENANT_READS, async ({ tenant, after }): Promise<LogPage<FeedbackRow>> => {
    try {
      const res = await tenantFetch(tenant.id, 'feedback-service', feedbackPath(query, top, after), { signal });
      if (!res.ok) return { tenantId: tenant.id, status: 'error' };
      const body = (await res.json()) as { feedback?: StoredFeedback[]; page?: { next?: string } };
      return {
        tenantId: tenant.id,
        status: 'ok',
        rows: (body.feedback ?? []).map((entry, index) => toFeedbackRow(tenant.id, after ?? '', index, entry)),
        next: body.page?.next,
      };
    } catch {
      return { tenantId: tenant.id, status: 'error' };
    }
  });

async function readAdminBatch(
  batch: TenantPageRequest[],
  query: FeedbackQuery,
  top: number,
  signal?: AbortSignal,
): Promise<Array<LogPage<FeedbackRow>>> {
  const failed = (): Array<LogPage<FeedbackRow>> =>
    batch.map(({ tenant }) => ({ tenantId: tenant.id, status: 'error' }));
  try {
    const res = await apiFetch('/api/feedback/pages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({ tenants: batch.map(({ tenant, after }) => ({ id: tenant.id, after })), query, top }),
    });
    if (!res.ok) return failed();
    const { pages } = (await res.json()) as { pages: AdminPage[] };
    return pages.map(
      (page): LogPage<FeedbackRow> =>
        page.status === 'ok'
          ? {
              tenantId: page.tenantId,
              status: 'ok',
              rows: (page.feedback ?? []).map((row) => ({ ...row, tenantId: page.tenantId })),
              next: page.next,
            }
          : { tenantId: page.tenantId, status: 'error' },
    );
  } catch {
    return failed();
  }
}

export const adminFeedbackSource: FeedbackSource = async (requests, query, top, signal) =>
  (await Promise.all(inAdminBatches(requests).map((batch) => readAdminBatch(batch, query, top, signal)))).flat();

export async function readFeedbackSites(tenantId: string, admin: boolean): Promise<string[]> {
  try {
    const res = admin
      ? await apiFetch(`/api/feedback/sites?tenantId=${encodeURIComponent(tenantId)}`)
      : await tenantFetch(tenantId, 'feedback-service', '/feedback/v1/sites');
    if (!res.ok) return [];
    const body = await res.json();
    const sites: string[] = admin ? body.sites : body;
    return [...sites].sort();
  } catch {
    return [];
  }
}
