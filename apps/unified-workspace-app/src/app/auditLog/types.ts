export const AUDIT_READER_ROLE = 'urn:ads:platform:audit-service:audit-reader';
export const SEVERITIES = ['info', 'warning', 'critical'] as const;
export const CATEGORIES = ['administrative', 'runtime', 'security', 'data-access', 'diagnostic'] as const;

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
}

export interface AuditRow {
  id: string;
  tenantId: string;
  occurredAt: string;
  namespace: string;
  action: string;
  severity: string;
  actor?: string;
}

export interface TenantPageRequest {
  tenant: AuditTenant;
  after?: string;
}

export type TenantPage =
  | { tenantId: string; status: 'ok'; rows: AuditRow[]; next?: string }
  | { tenantId: string; status: 'error' };

export type AuditSource = (
  requests: TenantPageRequest[],
  query: AuditQuery,
  top: number,
  signal?: AbortSignal,
) => Promise<TenantPage[]>;

// The services and action names audit-service knows of, to tell a typed service from a typed action.
export type AuditCatalog = Array<{ namespace: string; actions: string[] }>;

export type AuditCatalogSource = (tenants: AuditTenant[]) => Promise<AuditCatalog>;
