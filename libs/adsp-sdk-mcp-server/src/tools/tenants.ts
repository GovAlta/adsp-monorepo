import { getServiceUrls, HttpRequestError, ServiceNotInDirectoryError } from '@abgov/adsp-cli';
import type { CallerSignIn } from './types';

const TENANT_SERVICE_URN = 'urn:ads:platform:tenant-service:v2';
const REQUEST_TIMEOUT_MS = 10_000;

export interface Tenant {
  id: string;
  name: string;
  realm: string;
}

interface TenantsResponse {
  results?: (Tenant & { status?: string })[];
}

/** The active tenants whose administrator email is `email`, read from tenant-service with the caller's core token. */
export async function fetchActiveTenants(caller: CallerSignIn, accessToken: string, email: string): Promise<Tenant[]> {
  const tenantServiceUrl = (await getServiceUrls(caller.directoryServiceUrl))[TENANT_SERVICE_URN];
  if (!tenantServiceUrl) {
    throw new ServiceNotInDirectoryError(TENANT_SERVICE_URN);
  }
  const url = new URL(`${tenantServiceUrl.replace(/\/+$/, '')}/tenants`);
  url.searchParams.set('adminEmail', email);

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new HttpRequestError(response.status, `tenant-service request failed with status ${response.status}.`);
  }
  const { results = [] } = (await response.json()) as TenantsResponse;
  return results.filter((tenant) => tenant.status === 'active').map(({ id, name, realm }) => ({ id, name, realm }));
}
