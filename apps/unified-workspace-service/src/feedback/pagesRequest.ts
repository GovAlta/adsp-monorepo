import { MAX_TENANTS_PER_REQUEST } from '../audit/pagesRequest';

const MAX_TOP = 50;
// Feedback is sparse, so it can be read 12 months at a time; the end day counts in full, so that's 366 days.
const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;
const MAX_TEXT_LENGTH = 256;

export interface FeedbackQuery {
  occurredFrom: string;
  occurredTo: string;
  site?: string;
}

export interface TenantPageRequest {
  id: string;
  after?: string;
}

export interface PagesRequest {
  tenants: TenantPageRequest[];
  query: FeedbackQuery;
  top: number;
}

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH;
const isOptionalText = (value: unknown) => value === undefined || isText(value);
const toTime = (value: unknown) => (typeof value === 'string' ? Date.parse(value) : NaN);

export function parsePagesRequest(body: unknown): { request: PagesRequest } | { error: string } {
  const { tenants, query, top } = (body ?? {}) as { tenants?: unknown; query?: unknown; top?: unknown };

  if (!Array.isArray(tenants) || tenants.length < 1 || tenants.length > MAX_TENANTS_PER_REQUEST) {
    return { error: `tenants must list 1 to ${MAX_TENANTS_PER_REQUEST} tenants.` };
  }
  const requested = tenants as Array<{ id?: unknown; after?: unknown } | null>;
  if (!requested.every((tenant) => tenant && isText(tenant.id) && isOptionalText(tenant.after))) {
    return { error: 'Each tenant needs an id, and after must be a cursor.' };
  }
  if (typeof top !== 'number' || !Number.isInteger(top) || top < 1 || top > MAX_TOP) {
    return { error: `top must be from 1 to ${MAX_TOP}.` };
  }

  const { occurredFrom, occurredTo, site } = (query ?? {}) as Record<string, unknown>;
  const from = toTime(occurredFrom);
  const to = toTime(occurredTo);
  if (isNaN(from) || isNaN(to) || from > to) {
    return { error: 'occurredFrom and occurredTo must be dates, with the start first.' };
  }
  if (to - from > MAX_RANGE_MS) {
    return { error: 'The time range can be at most 12 months.' };
  }
  if (!isOptionalText(site)) {
    return { error: `site must be at most ${MAX_TEXT_LENGTH} characters.` };
  }

  return {
    request: {
      tenants: requested.map((tenant) => ({
        id: tenant?.id as string,
        ...(tenant?.after ? { after: tenant.after as string } : {}),
      })),
      query: {
        occurredFrom: new Date(from).toISOString(),
        occurredTo: new Date(to).toISOString(),
        ...(isText(site) ? { site } : {}),
      },
      top,
    },
  };
}
