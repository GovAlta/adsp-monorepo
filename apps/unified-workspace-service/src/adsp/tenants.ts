import { adspGet, getServiceToken } from './client';
import { serviceUrl } from './directory';

export interface TenantSummary {
  id: string;
  name: string;
  realm: string;
}

export async function findTenant(realmOrId: string): Promise<TenantSummary | undefined> {
  const token = await getServiceToken();
  const { results } = await adspGet<{ results: TenantSummary[] }>(`${serviceUrl('tenant-service:v2')}/tenants`, token);
  return results.find((tenant) => tenant.realm === realmOrId || tenant.id === realmOrId);
}
