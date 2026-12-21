import type { AuditTenant, AuditTimeRange } from '../auditLog/types';
import { apiFetch } from '../tokenHandler';
import type { FeedbackRow, FeedbackSource } from './types';

export const EXPORT_PAGE_SIZE = 50;
export const MAX_EXPORT_ROWS = 50_000;

export class FeedbackExportError extends Error {}

export interface CollectOptions {
  source: FeedbackSource;
  tenant: AuditTenant;
  sites: string[];
  range: AuditTimeRange;
  signal?: AbortSignal;
  onProgress?: (count: number) => void;
}

export async function collectFeedback({
  source,
  tenant,
  sites,
  range,
  signal,
  onProgress,
}: CollectOptions): Promise<{ rows: FeedbackRow[]; truncated: boolean }> {
  const rows: FeedbackRow[] = [];
  if (!tenant?.id) throw new FeedbackExportError('Choose a tenant to export.');
  for (const site of sites.length > 0 ? sites : [undefined]) {
    let after: string | undefined;
    do {
      if (signal?.aborted) throw new DOMException('The export was cancelled.', 'AbortError');
      const [page] = await source([{ tenant, after }], { ...range, site }, EXPORT_PAGE_SIZE, signal);
      if (!page || page.status !== 'ok') throw new FeedbackExportError('Feedback could not be read.');
      rows.push(...page.rows);
      onProgress?.(rows.length);
      if (rows.length >= MAX_EXPORT_ROWS) return { rows: rows.slice(0, MAX_EXPORT_ROWS), truncated: true };
      after = page.next;
    } while (after);
  }
  return { rows, truncated: false };
}

export function downloadCsv(fileName: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export interface ExportAudit {
  tenantId: string;
  range: AuditTimeRange;
  sites: string[];
  status: 'success' | 'failure';
  recordCount?: number;
}

export async function recordFeedbackExport({
  tenantId,
  range,
  sites,
  status,
  recordCount,
}: ExportAudit): Promise<void> {
  try {
    await apiFetch('/api/feedback-exports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId, ...range, sites, status, recordCount }),
    });
  } catch {
    return;
  }
}
