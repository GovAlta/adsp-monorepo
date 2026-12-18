export const MAX_TENANTS_PER_REQUEST = 100;
const MAX_TOP = 50;
const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000;
const MAX_TEXT_LENGTH = 256;
const STATUSES = ['success', 'failure', 'blocked', 'error'];
const SEVERITIES = ['info', 'warning', 'critical'];
const CATEGORIES = ['administrative', 'runtime', 'security', 'data-access', 'diagnostic'];

export interface AuditQuery {
  occurredFrom: string;
  occurredTo: string;
  namespace?: string;
  action?: string;
  status?: string;
  severity?: string;
  category?: string;
  excludeActions?: string;
  excludeActionsBy?: string;
}

export interface TenantPageRequest {
  id: string;
  after?: string;
}

export interface PagesRequest {
  tenants: TenantPageRequest[];
  query: AuditQuery;
  top: number;
}

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT_LENGTH;
const isOptionalText = (value: unknown) => value === undefined || isText(value);
const isOptionalOneOf = (value: unknown, allowed: string[]) =>
  value === undefined || (typeof value === 'string' && allowed.includes(value));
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

  const fields = (query ?? {}) as Record<string, unknown>;
  const { occurredFrom, occurredTo, namespace, action, status, severity, category, excludeActions, excludeActionsBy } =
    fields;
  const from = toTime(occurredFrom);
  const to = toTime(occurredTo);
  if (isNaN(from) || isNaN(to) || from > to) {
    return { error: 'occurredFrom and occurredTo must be dates, with the start first.' };
  }
  if (to - from > MAX_RANGE_MS) {
    return { error: 'The time range can be at most 31 days.' };
  }
  if (!isOptionalText(namespace) || !isOptionalText(action)) {
    return { error: `namespace and action must be at most ${MAX_TEXT_LENGTH} characters.` };
  }
  if (
    !isOptionalOneOf(status, STATUSES) ||
    !isOptionalOneOf(severity, SEVERITIES) ||
    !isOptionalOneOf(category, CATEGORIES)
  ) {
    return { error: 'status, severity or category is not a known value.' };
  }
  if (!isOptionalText(excludeActions) || !isOptionalText(excludeActionsBy)) {
    return { error: `excludeActions and excludeActionsBy must be at most ${MAX_TEXT_LENGTH} characters.` };
  }

  const filters = { namespace, action, status, severity, category, excludeActions, excludeActionsBy } as Record<
    string,
    string | undefined
  >;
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
