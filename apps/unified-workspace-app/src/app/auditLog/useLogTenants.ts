import { useCallback, useEffect, useMemo, useState } from 'react';
import { isPlatformAdmin } from '../access';
import { useTenantConnections } from '../TenantConnectionsContext';
import { getTokenHandlerSession } from '../tokenHandler';
import type { SessionResponse } from '../types';
import type { ApiState } from '../useApi';
import type { AuditTenant } from './types';

export interface LogTenants {
  tenants: AuditTenant[];
  admin: boolean;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

interface ListedTenant {
  id: string;
  name: string;
  status: string;
}

// The caller's `/api/tenants` result, so a page that already lists tenants doesn't fetch them twice.
export type AuditTenantList = ApiState<{ tenants?: ListedTenant[] }>;

const SESSION_ERROR = "Couldn't check which tenants you can read.";

export interface LogTenantsOptions {
  // Reads the user's own readable tenants with their tenant tokens, even for a platform admin, so nothing is read
  // with AUW's service account.
  ownTenantsOnly?: boolean;
}

// Non-admins read only where their tenant token holds the role; the services refuse the other tokens outright.
export function useLogTenants(
  session: SessionResponse,
  tenantList: AuditTenantList,
  role: string,
  { ownTenantsOnly = false }: LogTenantsOptions = {},
): LogTenants {
  const admin = !ownTenantsOnly && isPlatformAdmin(session);
  const { states } = useTenantConnections();
  const connectedKey = Object.keys(states)
    .filter((id) => states[id] === 'connected')
    .sort()
    .join(',');
  const connecting = Object.values(states).includes('connecting');
  const [readableIds, setReadableIds] = useState<string[] | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionVersion, setSessionVersion] = useState(0);

  useEffect(() => {
    if (admin) return;
    let active = true;
    setSessionError(null);
    getTokenHandlerSession()
      .then((thSession) => {
        if (!active) return;
        if (!thSession) {
          setSessionError(SESSION_ERROR);
          return;
        }
        setReadableIds(
          thSession.tenants.filter((tenant) => tenant.roles?.includes(role)).map((tenant) => tenant.tenantId),
        );
      })
      .catch(() => active && setSessionError(SESSION_ERROR));
    return () => {
      active = false;
    };
  }, [admin, role, connectedKey, sessionVersion]);

  const tenants = useMemo(
    () =>
      (tenantList.data?.tenants ?? [])
        .filter((tenant) => (admin ? tenant.status === 'active' : readableIds?.includes(tenant.id)))
        .map(({ id, name }) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [tenantList.data, admin, readableIds],
  );

  const { reload: reloadTenantList } = tenantList;
  const reload = useCallback(() => {
    reloadTenantList();
    setSessionVersion((v) => v + 1);
  }, [reloadTenantList]);

  // With nothing readable yet, a tenant still connecting may hold the role, so "no access" would be premature.
  const waitingForTenants = !admin && !sessionError && (readableIds === null || (tenants.length === 0 && connecting));

  return {
    tenants,
    admin,
    loading: tenantList.loading || waitingForTenants,
    error: tenantList.error ?? sessionError,
    reload,
  };
}
