import { adminCatalog, adminSource, tenantTokenCatalog, tenantTokenSource } from './sources';
import { AUDIT_READER_ROLE } from './types';
import type { AuditCatalogSource, AuditLogSource, AuditTenant } from './types';
import { useLogTenants } from './useLogTenants';
import type { AuditTenantList, LogTenantsOptions } from './useLogTenants';
import type { SessionResponse } from '../types';

export type { AuditTenantList } from './useLogTenants';

export interface AuditTenants {
  tenants: AuditTenant[];
  source: AuditLogSource;
  catalog: AuditCatalogSource;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export function useAuditTenants(
  session: SessionResponse,
  tenantList: AuditTenantList,
  options: LogTenantsOptions = {},
): AuditTenants {
  const { admin, ...readable } = useLogTenants(session, tenantList, AUDIT_READER_ROLE, options);
  return {
    ...readable,
    source: admin ? adminSource : tenantTokenSource,
    catalog: admin ? adminCatalog : tenantTokenCatalog,
  };
}
