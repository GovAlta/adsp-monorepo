import { tenantFetch } from './tokenHandler';

export interface TenantFailure {
  tenantId: string;
  tenantName: string;
  status: number | 'error';
}

export interface PerTenantResult<T> {
  results: T[];
  failures: TenantFailure[];
}

export async function fetchPerTenant<T>(
  tenants: Array<{ id: string; name: string }>,
  target: string,
  path: string,
  parse: (res: Response) => Promise<T[]>,
): Promise<PerTenantResult<T>> {
  const outcomes = await Promise.all(
    tenants.map(async (tenant): Promise<{ results: T[]; failure?: TenantFailure }> => {
      try {
        const res = await tenantFetch(tenant.id, target, path);
        if (res.status === 404 || res.status === 401 || res.status === 403) return { results: [] };
        if (!res.ok) {
          console.warn(`${target} request failed for tenant '${tenant.name}': HTTP ${res.status}`);
          return { results: [], failure: { tenantId: tenant.id, tenantName: tenant.name, status: res.status } };
        }
        return { results: await parse(res) };
      } catch (err) {
        console.warn(`${target} request failed for tenant '${tenant.name}': ${(err as Error).message}`);
        return { results: [], failure: { tenantId: tenant.id, tenantName: tenant.name, status: 'error' } };
      }
    }),
  );
  return {
    results: outcomes.flatMap((o) => o.results),
    failures: outcomes.flatMap((o) => (o.failure ? [o.failure] : [])),
  };
}
