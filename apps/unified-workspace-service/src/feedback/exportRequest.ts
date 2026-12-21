const MAX_TEXT_LENGTH = 256;
const MAX_SITES = 100;
const MAX_RECORDS = 1_000_000;
const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;

export interface ExportRequest {
  tenantId: string;
  occurredFrom: string;
  occurredTo: string;
  sites: string[];
  status: 'success' | 'failure';
  recordCount?: number;
}

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH;
const toIso = (value: unknown) =>
  typeof value === 'string' && !isNaN(Date.parse(value)) ? new Date(value).toISOString() : null;

export function parseExportRequest(body: unknown): { request: ExportRequest } | { error: string } {
  const { tenantId, occurredFrom, occurredTo, sites, status, recordCount } = (body ?? {}) as Record<string, unknown>;

  if (!isText(tenantId)) {
    return { error: 'tenantId is required.' };
  }
  const from = toIso(occurredFrom);
  const to = toIso(occurredTo);
  if (!from || !to || from > to) {
    return { error: 'occurredFrom and occurredTo must be dates, with the start first.' };
  }
  if (Date.parse(to) - Date.parse(from) > MAX_RANGE_MS) {
    return { error: 'The time range can be at most 12 months.' };
  }
  if (sites !== undefined && (!Array.isArray(sites) || sites.length > MAX_SITES || !sites.every(isText))) {
    return { error: `sites must list at most ${MAX_SITES} sites.` };
  }
  if (status !== 'success' && status !== 'failure') {
    return { error: 'status must be success or failure.' };
  }
  if (
    recordCount !== undefined &&
    (typeof recordCount !== 'number' || !Number.isInteger(recordCount) || recordCount < 0 || recordCount > MAX_RECORDS)
  ) {
    return { error: 'recordCount must be a count of records.' };
  }

  return {
    request: {
      tenantId,
      occurredFrom: from,
      occurredTo: to,
      sites: (sites as string[] | undefined) ?? [],
      status,
      ...(typeof recordCount === 'number' ? { recordCount } : {}),
    },
  };
}
