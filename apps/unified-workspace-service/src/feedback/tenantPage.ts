import { serviceUrl } from '../adsp/directory';
import { failureOf, getTenantData, readEachTenant } from '../adsp/tenantReads';
import { logger } from '../logger';
import type { FeedbackQuery, TenantPageRequest } from './pagesRequest';

interface StoredFeedback {
  timestamp: string;
  context: { site: string; view: string };
  value: { rating: string; ratingValue: number; comment?: string; technicalIssue?: string };
}

export interface FeedbackRow {
  id: string;
  occurredAt: string;
  site: string;
  view: string;
  rating: string;
  ratingValue: number;
  comment: string;
  technicalIssue: string;
}

export type TenantPage =
  | { tenantId: string; status: 'ok'; feedback: FeedbackRow[]; next?: string }
  | { tenantId: string; status: 'error' };

// Only these fields leave the service; the correlation ID can be an app's own record ID. Feedback has no ID, so a row
// is named by the page it came from and its place on that page.
function toFeedbackRow(page: string, index: number, { timestamp, context, value }: StoredFeedback): FeedbackRow {
  return {
    id: `${page}:${index}`,
    occurredAt: timestamp,
    site: context.site,
    view: context.view,
    rating: value.rating,
    ratingValue: value.ratingValue,
    comment: value.comment ?? '',
    technicalIssue: value.technicalIssue ?? '',
  };
}

function feedbackUrl({ id, after }: TenantPageRequest, { occurredFrom, occurredTo, site }: FeedbackQuery, top: number) {
  const params = new URLSearchParams({ tenantId: id, start: occurredFrom, end: occurredTo, top: String(top) });
  if (site) params.set('site', site);
  if (after) params.set('after', after);
  return `${serviceUrl('feedback-service:v1')}/feedback?${params}`;
}

export async function readTenantPage(
  token: string,
  tenant: TenantPageRequest,
  query: FeedbackQuery,
  top: number,
): Promise<TenantPage> {
  try {
    const data = await getTenantData<{ feedback?: StoredFeedback[]; page?: { next?: string } }>(
      feedbackUrl(tenant, query, top),
      token,
    );
    const page = tenant.after ?? '';
    return {
      tenantId: tenant.id,
      status: 'ok',
      feedback: (data.feedback ?? []).map((entry, index) => toFeedbackRow(page, index, entry)),
      next: data.page?.next,
    };
  } catch (err) {
    logger.warn(`Feedback for ${tenant.id} unavailable: ${failureOf(err)}`);
    return { tenantId: tenant.id, status: 'error' };
  }
}

export function readPages(
  token: string,
  tenants: TenantPageRequest[],
  query: FeedbackQuery,
  top: number,
  callerGone: () => boolean,
): Promise<TenantPage[]> {
  return readEachTenant(
    tenants,
    (tenant) => readTenantPage(token, tenant, query, top),
    (tenant): TenantPage => ({ tenantId: tenant.id, status: 'error' }),
    callerGone,
  );
}

// feedback-service's own site list finds tenants by name for core users, so admins read the configuration directly.
// It's stored as a list of sites; feedback-service turns it into a map keyed by URL only when it reads it.
export async function readTenantSites(token: string, tenantId: string): Promise<string[]> {
  const configuration = await getTenantData<{ sites?: Array<{ url: string }> } | null>(
    `${serviceUrl('configuration-service:v2')}/configuration/platform/feedback-service/latest?tenantId=${encodeURIComponent(tenantId)}`,
    token,
  );
  return (configuration?.sites ?? []).map((site) => site.url).sort();
}
