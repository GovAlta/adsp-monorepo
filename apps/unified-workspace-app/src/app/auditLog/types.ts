export const AUDIT_READER_ROLE = 'urn:ads:platform:audit-service:audit-reader';
export const SEVERITIES = ['info', 'warning', 'critical'] as const;
export const CATEGORIES = ['administrative', 'runtime', 'security', 'data-access', 'diagnostic'] as const;

// What audit-service records when the workspace reads a tenant's audit log, as namespace:action pairs.
export const WORKSPACE_READ_ACTIONS = ['audit-service:events.list-all', 'audit-service:events.list'].join(',');

export interface AuditTenant {
  id: string;
  name: string;
}

export interface AuditTimeRange {
  occurredFrom: string;
  occurredTo: string;
}

export interface AuditQuery extends AuditTimeRange {
  namespace?: string;
  action?: string;
  severity?: string;
  category?: string;
  excludeActions?: string;
  excludeActionsBy?: string;
}

// What the merge needs of a row; Audit Log and Event Logs each add their own fields.
export interface LogRow {
  id: string;
  tenantId: string;
  occurredAt: string;
}

export interface AuditRow extends LogRow {
  namespace: string;
  action: string;
  severity: string;
  actor?: string;
}

export interface TenantPageRequest {
  tenant: AuditTenant;
  after?: string;
}

export type LogPage<R extends LogRow> =
  | { tenantId: string; status: 'ok'; rows: R[]; next?: string }
  | { tenantId: string; status: 'error' };

export type LogSource<R extends LogRow, Q> = (
  requests: TenantPageRequest[],
  query: Q,
  top: number,
  signal?: AbortSignal,
) => Promise<Array<LogPage<R>>>;

export type TenantPage = LogPage<AuditRow>;

export type AuditSource = LogSource<AuditRow, AuditQuery>;

export interface CrossTenantPage<R extends LogRow> {
  rows: R[];
  next?: string;
}

// Reads every tenant in one request, newest first, so one cursor pages through them all.
export interface CrossTenantSource<R extends LogRow, Q> {
  page(
    tenants: AuditTenant[],
    query: Q,
    top: number,
    after?: string,
    signal?: AbortSignal,
  ): Promise<CrossTenantPage<R> | null>;
}

export type AuditLogSource = AuditSource | CrossTenantSource<AuditRow, AuditQuery>;

// The services and action names audit-service knows of, to tell a typed service from a typed action.
export type AuditCatalog = Array<{ namespace: string; actions: string[] }>;

export type AuditCatalogSource = (tenants: AuditTenant[]) => Promise<AuditCatalog>;
