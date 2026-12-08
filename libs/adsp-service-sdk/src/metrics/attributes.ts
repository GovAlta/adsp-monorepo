import type { AdspId } from '../utils/adspId';

/**
 * Label that tenant business (usage) metrics carry the tenant on. Its value is the bare tenant id from
 * {@link toTenantMetricLabel}.
 */
export const TENANT_METRIC_LABEL = 'adsp_tenant_id';

const TENANT_METRIC_LABEL_VALUE = /^[A-Za-z0-9_-]{1,100}$/;

// The trailing path segment of a tenant URN, e.g. 64d4eef5abc788a358dece8c. A bare id is its own last segment.
function toTenantIdSegment(tenantId?: AdspId | string | null): string | undefined {
  return tenantId ? tenantId.toString().split('/').pop() || undefined : undefined;
}

/**
 * The {@link TENANT_METRIC_LABEL} (`adsp_tenant_id`) value for a tenant business metric: the bare tenant id,
 * e.g. `64d4eef5abc788a358dece8c` for `urn:ads:platform:tenant-service:v2:/tenants/64d4eef5abc788a358dece8c`.
 *
 * Accepts the tenant `AdspId`, the tenant URN string or an already bare id. New tenant business metrics must
 * use this helper so tenant usage reports, rollups and the tenant filter match every service's series.
 *
 * This never throws, so recording a metric cannot fail a request. It returns `undefined` when there is no
 * tenant id (the label is then omitted) and otherwise returns the trailing segment verbatim, without
 * validating it. Code that builds a query from the value should use {@link requireTenantMetricLabel} instead.
 *
 * Tenant formats differ by signal on purpose:
 * - business metrics: `adsp_tenant_id` = bare id, which reports and rollups select on;
 * - HTTP and benchmark metrics: `adsp_tenant_id` = bare id for the tenant filter, plus `adsp.tenant` =
 *   `<name> <id>` (see {@link formatTenantAttribute}) for readable Grafana legends;
 * - spans: the full tenant URN, for exact-match filtering.
 *
 * Wherever `adsp_tenant_id` appears, including structured logs, it holds this bare id, so signals join on it.
 */
export function toTenantMetricLabel(tenantId?: AdspId | string | null): string | undefined {
  return toTenantIdSegment(tenantId);
}

/**
 * The same value as {@link toTenantMetricLabel}, but throws when there is no tenant id or the value is not
 * a safe label value (1 to 100 of `A-Z`, `a-z`, `0-9`, `_` and `-`). For code that interpolates the value
 * into a query such as PromQL; do not use it on a metric recording path.
 */
export function requireTenantMetricLabel(tenantId?: AdspId | string | null): string {
  const value = toTenantIdSegment(tenantId);
  if (!value || !TENANT_METRIC_LABEL_VALUE.test(value)) {
    throw new Error('Tenant ID cannot be used as a metric label value.');
  }
  return value;
}

/**
 * Combine the tenant name and id into a single metric label value, e.g. `Wildfire 64d4eef5abc788a358dece8c`.
 *
 * Name and id are one-to-one, so carrying them as separate labels adds index weight without
 * distinguishing any additional series. The name leads because Grafana legends truncate from the
 * right; the bare id follows so the value still resolves to a specific tenant.
 *
 * The value must stay free of regex metacharacters. Grafana's `${var:regex}` formatter
 * backslash-escapes them and PromQL rejects the result -- `\(` and `\/` are not valid string
 * escapes -- so a value like `Wildfire (urn:ads:platform:tenant-service:v2:/tenants/64d4...)` makes
 * every panel that filters by tenant fail to parse. Hence the trailing path segment of the URN
 * rather than the whole URN, and no punctuation around it. The URN prefix is constant, so nothing
 * identifying is lost.
 *
 * A tenant *name* containing a metacharacter (there is a `roy.test` in dev) is still a hazard here,
 * because the name is passed through verbatim. Dashboards should interpolate with `${var:pipe}`
 * rather than `${var:regex}`: pipe does not escape, and a `.` in a name still matches itself.
 *
 * Spans keep adsp.tenant.id and adsp.tenant.name as separate attributes. Span attributes are not
 * aggregated, so they cost nothing there, and the full URN supports exact-match TraceQL filtering.
 */
export function formatTenantAttribute(tenantId?: string, tenantName?: string): string | undefined {
  const id = toTenantIdSegment(tenantId);

  if (id && tenantName) {
    return `${tenantName} ${id}`;
  }

  return tenantName || id || undefined;
}
