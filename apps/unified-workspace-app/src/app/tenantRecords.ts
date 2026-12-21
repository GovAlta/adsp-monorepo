import { useMemo } from 'react';
import { useTenantConnections } from './TenantConnectionsContext';
import { responseError } from './apiError';
import { fetchPerTenant, type TenantFailure } from './tenantFetchAll';
import { tenantFetch } from './tokenHandler';
import { useApi } from './useApi';

export const VALUE_READER_ROLE = 'urn:ads:platform:value-service:value-reader';
export const FEEDBACK_READER_ROLE = 'urn:ads:platform:feedback-service:feedback-reader';
export const FORM_ADMIN_ROLE = 'urn:ads:platform:form-service:form-admin';
export const TENANT_ADMIN_ROLE = 'urn:ads:platform:tenant-service:tenant-admin';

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

export type FormAccess = 'anonymous' | 'restricted' | 'signed-in';

export interface FormDefinitionRecord {
  id: string;
  name: string;
  description: string;
  tenantName: string;
  tenantRealm: string;
  submissionCount: number | null;
  lastUpdated: string | null;
  access: FormAccess;
  applicantRoles: string[];
}

interface RawFormDefinition {
  id: string;
  name?: string;
  description?: string;
  created?: string;
  anonymousApply?: boolean;
  applicantRoles?: string[];
  registration?: { enabled?: boolean };
  submissionCount?: number | null;
}

function accessOf({ anonymousApply, registration }: RawFormDefinition): FormAccess {
  if (anonymousApply) return 'anonymous';
  return registration?.enabled ? 'restricted' : 'signed-in';
}

interface RawFormDefinitionPage {
  results?: RawFormDefinition[];
  page?: { next?: string };
}

const DEFINITIONS_PAGE_SIZE = 100;

const definitionsPath = (after?: string) =>
  `/form/v1/definitions?top=${DEFINITIONS_PAGE_SIZE}${after ? `&after=${encodeURIComponent(after)}` : ''}`;

async function readDefinitions(tenant: ReaderTenant, first: Response): Promise<RawFormDefinition[]> {
  const definitions: RawFormDefinition[] = [];
  let page = (await first.json()) as RawFormDefinitionPage;
  for (;;) {
    definitions.push(...(page.results ?? []));
    const after = page.page?.next;
    if (!after) return definitions;
    const res = await tenantFetch(tenant.id, 'form-service', definitionsPath(after));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    page = (await res.json()) as RawFormDefinitionPage;
  }
}

export interface FormDefinitionBatch {
  definitions: FormDefinitionRecord[];
  failures: TenantFailure[];
}

export async function fetchWorkspaceFormDefinitions(tenant: ReaderTenant): Promise<FormDefinitionBatch> {
  const failed = (status: number | 'error'): FormDefinitionBatch => ({
    definitions: [],
    failures: [{ tenantId: tenant.id, tenantName: tenant.name, status }],
  });
  let res: Response;
  try {
    res = await fetch(`/api/form-statistics?tenantRealm=${encodeURIComponent(tenant.realm)}`);
  } catch {
    return failed('error');
  }
  if (res.status === 401 || res.status === 403) throw new Error(await responseError(res));
  if (!res.ok) return failed(res.status);
  try {
    const { definitions } = (await res.json()) as { definitions?: Partial<FormDefinitionRecord>[] };
    return {
      definitions: (definitions ?? []).map(
        (definition): FormDefinitionRecord => ({
          description: '',
          submissionCount: null,
          lastUpdated: null,
          access: 'signed-in',
          applicantRoles: [],
          ...definition,
          id: definition.id ?? '',
          name: definition.name ?? definition.id ?? '',
          tenantName: definition.tenantName ?? tenant.name,
          tenantRealm: definition.tenantRealm ?? tenant.realm,
        }),
      ),
      failures: [],
    };
  } catch {
    return failed('error');
  }
}

const MAX_CONCURRENT_TENANTS = 6;

export async function readFormDefinitions(
  tenants: ReaderTenant[],
  read: (tenant: ReaderTenant) => Promise<FormDefinitionBatch>,
  onBatch: (batch: FormDefinitionBatch) => void,
): Promise<void> {
  const queue = [...tenants];
  const worker = async () => {
    for (let tenant = queue.shift(); tenant; tenant = queue.shift()) {
      onBatch(await read(tenant));
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_TENANTS, tenants.length) }, worker));
}

export async function fetchTenantFormDefinitions(
  tenants: ReaderTenant[],
): Promise<FormDefinitionBatch> {
  const outcomes = await Promise.all(
    tenants.map((tenant) =>
      fetchPerTenant([tenant], 'form-service', definitionsPath(), async (res) => {
        const results = await readDefinitions(tenant, res);
        return results.map(
          (definition): FormDefinitionRecord => ({
            id: definition.id,
            name: definition.name ?? definition.id,
            description: definition.description ?? '',
            tenantName: tenant.name,
            tenantRealm: tenant.realm,
            submissionCount: typeof definition.submissionCount === 'number' ? definition.submissionCount : null,
            lastUpdated: definition.created ?? null,
            access: accessOf(definition),
            applicantRoles: definition.applicantRoles ?? [],
          }),
        );
      }),
    ),
  );
  return {
    definitions: outcomes.flatMap((outcome) => outcome.results),
    failures: outcomes.flatMap((outcome) => outcome.failures),
  };
}
