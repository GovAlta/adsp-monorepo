import { MAX_TENANTS_PER_REQUEST } from '../audit/pagesRequest';

const MAX_TOP = 50;
const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000;
const MAX_TEXT_LENGTH = 256;
// value-service's own limit for event namespaces and names.
const MAX_NAME_LENGTH = 50;

export interface EventQuery {
  occurredFrom: string;
  occurredTo: string;
  namespace?: string;
  name?: string;
  correlationId?: string;
}

export interface TenantPageRequest {
  id: string;
  after?: string;
}

export interface PagesRequest {
  tenants: TenantPageRequest[];
  query: EventQuery;
  top: number;
}

const isText = (value: unknown, max = MAX_TEXT_LENGTH): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;
const isOptionalText = (value: unknown, max = MAX_TEXT_LENGTH) => value === undefined || isText(value, max);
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

  const { occurredFrom, occurredTo, namespace, name, correlationId } = (query ?? {}) as Record<string, unknown>;
  const from = toTime(occurredFrom);
  const to = toTime(occurredTo);
  if (isNaN(from) || isNaN(to) || from > to) {
    return { error: 'occurredFrom and occurredTo must be dates, with the start first.' };
  }
  if (to - from > MAX_RANGE_MS) {
    return { error: 'The time range can be at most 31 days.' };
  }
  if (!isOptionalText(namespace, MAX_NAME_LENGTH) || !isOptionalText(name, MAX_NAME_LENGTH)) {
    return { error: `namespace and name must be at most ${MAX_NAME_LENGTH} characters.` };
  }
  if (!isOptionalText(correlationId)) {
    return { error: `correlationId must be at most ${MAX_TEXT_LENGTH} characters.` };
  }

  const filters = { namespace, name, correlationId } as Record<string, string | undefined>;
  return {
    request: {
      tenants: requested.map((tenant) => ({
        id: tenant?.id as string,
        ...(tenant?.after ? { after: tenant.after as string } : {}),
      })),
      query: {
        occurredFrom: new Date(from).toISOString(),
        occurredTo: new Date(to).toISOString(),
        ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined)),
      },
      top,
    },
  };
}
