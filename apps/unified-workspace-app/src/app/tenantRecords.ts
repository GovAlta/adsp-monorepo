import { useMemo } from 'react';
import { useTenantConnections } from './TenantConnectionsContext';
import { fetchPerTenant, type TenantFailure } from './tenantFetchAll';
import { useApi } from './useApi';

export const VALUE_READER_ROLE = 'urn:ads:platform:value-service:value-reader';
export const FEEDBACK_READER_ROLE = 'urn:ads:platform:feedback-service:feedback-reader';
export const FORM_ADMIN_ROLE = 'urn:ads:platform:form-service:form-admin';

export interface ReaderTenant {
  id: string;
  name: string;
  realm: string;
  roles: string[] | null;
}

export function useReaderTenants(role: string, enabled: boolean) {
  const tenantsApi = useApi<{ tenants?: ReaderTenant[] }>(enabled ? '/api/tenants?pageSize=1000' : null);
  const { states } = useTenantConnections();
  const tenants = useMemo(
    () => (tenantsApi.data?.tenants ?? []).filter((tenant) => tenant.roles?.includes(role)),
    [tenantsApi.data, role],
  );
  const connected = useMemo(() => tenants.filter((tenant) => states[tenant.id] === 'connected'), [tenants, states]);
  const connecting = tenants.some((tenant) => !states[tenant.id] || states[tenant.id] === 'connecting');
  const loading = enabled && (tenantsApi.loading || connecting);
  return {
    tenants,
    connected,
    loading,
    error: tenantsApi.error,
    missingRole: enabled && !tenantsApi.loading && !tenantsApi.error && tenants.length === 0,
  };
}

export interface FormRecord {
  id: string;
  name: string;
  tenantName: string;
  tenantId: string;
  submissionCount: number;
  dispositionCount?: number;
  createdAt: string;
  status: 'published' | 'draft' | 'archived';
}

interface RawForm {
  id: string;
  name?: string;
  status?: string;
  submissionCount?: number;
  dispositionCount?: number;
  created?: string;
  createdAt?: string;
}

export async function fetchTenantForms(
  tenants: ReaderTenant[],
): Promise<{ forms: FormRecord[]; failures: TenantFailure[] }> {
  const outcomes = await Promise.all(
    tenants.map((tenant) =>
      fetchPerTenant([tenant], 'form-service', '/form/v1/forms?top=100', async (res) => {
        const { results } = (await res.json()) as { results?: RawForm[] };
        return (results ?? []).map(
          (form): FormRecord => ({
            id: form.id,
            name: form.name ?? form.id,
            tenantName: tenant.name,
            tenantId: tenant.realm,
            submissionCount: form.submissionCount ?? 0,
            dispositionCount: form.dispositionCount,
            createdAt: form.created ?? form.createdAt ?? new Date().toISOString(),
            status: (form.status as FormRecord['status']) ?? 'published',
          }),
        );
      }),
    ),
  );
  return {
    forms: outcomes.flatMap((outcome) => outcome.results),
    failures: outcomes.flatMap((outcome) => outcome.failures),
  };
}
