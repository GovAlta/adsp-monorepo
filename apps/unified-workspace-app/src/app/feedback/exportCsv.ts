import type { FeedbackRow } from './types';

export const EXPORT_COLUMNS = [
  'Feedback ID',
  'Tenant',
  'Site / Domain',
  'Submission Date',
  'Rating',
  'Category',
  'Comments',
  'Source URL',
  'Technical Issue',
];

const BYTE_ORDER_MARK = '\uFEFF';
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;
const ID_LENGTH_BYTES = 16;

export const neutralizeFormula = (value: string): string => (FORMULA_START.test(value) ? `'${value}` : value);

export function csvCell(value: string): string {
  const safe = neutralizeFormula(value);
  return NEEDS_QUOTES.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function siteDomain(site: string): string {
  try {
    return new URL(site).hostname;
  } catch {
    return site;
  }
}

export async function feedbackId(row: FeedbackRow): Promise<string> {
  const content = [row.tenantId, row.occurredAt, row.site, row.view, row.rating, row.comment, row.technicalIssue];
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content.join('\u001f')));
  return Array.from(new Uint8Array(hash).slice(0, ID_LENGTH_BYTES), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

export async function buildFeedbackCsv(
  rows: FeedbackRow[],
  tenantName: string,
): Promise<{ csv: string; rowCount: number }> {
  const ids = await Promise.all(rows.map(feedbackId));
  const seen = new Set<string>();
  const lines: Array<{ occurredAt: string; line: string }> = [];
  rows.forEach((row, index) => {
    const id = ids[index];
    if (seen.has(id)) return;
    seen.add(id);
    const cells = [
      id,
      tenantName,
      siteDomain(row.site),
      row.occurredAt,
      row.rating,
      '',
      row.comment,
      row.site ? `${row.site}${row.view}` : '',
      row.technicalIssue,
    ];
    lines.push({ occurredAt: row.occurredAt, line: cells.map(csvCell).join(',') });
  });
  lines.sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : a.occurredAt > b.occurredAt ? -1 : 0));
  const body = [EXPORT_COLUMNS.join(','), ...lines.map(({ line }) => line)].join('\r\n');
  return { csv: `${BYTE_ORDER_MARK}${body}\r\n`, rowCount: lines.length };
}

const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export function feedbackFileName(tenantName: string, occurredFrom: string, occurredTo: string): string {
  return `feedback-${slug(tenantName) || 'tenant'}-${occurredFrom.slice(0, 10)}-to-${occurredTo.slice(0, 10)}.csv`;
}
