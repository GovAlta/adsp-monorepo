import { CONCURRENT_TENANT_READS, mapWithLimit } from '../auditLog/sources';
import type { AuditTenant, LogPage } from '../auditLog/types';
import type { FeedbackRow, FeedbackSource } from './types';

const SEPARATOR = '\u0000';

export const siteTenant = (tenant: AuditTenant, site: string): AuditTenant => ({
  id: `${tenant.id}${SEPARATOR}${site}`,
  name: tenant.name,
});

export const bySite =
  (source: FeedbackSource): FeedbackSource =>
  (requests, query, top, signal) =>
    mapWithLimit(requests, CONCURRENT_TENANT_READS, async ({ tenant, after }): Promise<LogPage<FeedbackRow>> => {
      const [tenantId, site] = tenant.id.split(SEPARATOR);
      const [page] = await source([{ tenant: { ...tenant, id: tenantId }, after }], { ...query, site }, top, signal);
      if (!page || page.status !== 'ok') return { tenantId: tenant.id, status: 'error' };
      return {
        tenantId: tenant.id,
        status: 'ok',
        rows: page.rows.map((row) => ({ ...row, id: `${site}|${row.id}` })),
        next: page.next,
      };
    });
