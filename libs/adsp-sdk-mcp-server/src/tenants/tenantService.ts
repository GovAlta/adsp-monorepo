import { getServiceUrls, HttpRequestError, ServiceNotInDirectoryError } from '@abgov/adsp-cli';

const TENANT_SERVICE_URN = 'urn:ads:platform:tenant-service:v2';

export interface CreatedTenant {
  id: string;
  name: string;
  status?: string;
}

export interface TenantRecord extends CreatedTenant {
  realm?: string;
}

/** limit and remaining are null for a tenant-service-admin, who has no limit. */
export interface CreationLimit {
  limit: number | null;
  used: number;
  remaining: number | null;
}

export interface TenantServiceClient {
  /** Anonymous. tenant-service leaves out tenants still provisioning, so a POST can still find the name taken. */
  isNameFree(name: string): Promise<boolean>;
  create(accessToken: string, name: string): Promise<CreatedTenant>;
  /** Undefined on a 404: provisioning failed and the tenant was rolled back. */
  get(accessToken: string, id: string): Promise<TenantRecord | undefined>;
  /** Undefined on a 404, from a tenant-service without the endpoint; tenant-service still enforces the limit. */
  getCreationLimit(accessToken: string): Promise<CreationLimit | undefined>;
}

interface TenantResponse {
  id: string;
  name: string;
  realm?: string;
  status?: string;
}

// tenant-service returns ids as `urn:ads:platform:tenant-service:v2:/tenants/<id>`.
const rawId = (urn: string) => urn.substring(urn.lastIndexOf('/') + 1);

async function errorMessage(response: Response): Promise<string> {
  const fallback = `tenant-service request failed with status ${response.status}.`;
  try {
    const body = (await response.json()) as { errorMessage?: unknown };
    return typeof body.errorMessage === 'string' && body.errorMessage ? body.errorMessage : fallback;
  } catch {
    return fallback;
  }
}

export function createTenantServiceClient(directoryServiceUrl: string, timeoutMs = 10_000): TenantServiceClient {
  async function serviceUrl(path: string): Promise<URL> {
    const url = (await getServiceUrls(directoryServiceUrl))[TENANT_SERVICE_URN];
    if (!url) {
      throw new ServiceNotInDirectoryError(TENANT_SERVICE_URN);
    }
    return new URL(`${url.replace(/\/+$/, '')}${path}`);
  }

  const tenantsUrl = (path = '') => serviceUrl(`/tenants${path}`);

  async function send(url: URL, init: RequestInit = {}, { notFoundOk = false } = {}): Promise<Response> {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok && !(notFoundOk && response.status === 404)) {
      throw new HttpRequestError(response.status, await errorMessage(response));
    }
    return response;
  }

  return {
    async isNameFree(name) {
      const url = await tenantsUrl();
      url.searchParams.set('name', name);
      const response = await send(url);
      const { results = [] } = (await response.json()) as { results?: unknown[] };
      return results.length === 0;
    },

    async create(accessToken, name) {
      const response = await send(await tenantsUrl(), {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const tenant = (await response.json()) as TenantResponse;
      return { id: rawId(tenant.id), name: tenant.name, status: tenant.status };
    },

    async get(accessToken, id) {
      const response = await send(
        await tenantsUrl(`/${encodeURIComponent(id)}`),
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
        { notFoundOk: true },
      );
      if (response.status === 404) {
        return undefined;
      }
      const tenant = (await response.json()) as TenantResponse;
      return { id: rawId(tenant.id), name: tenant.name, realm: tenant.realm, status: tenant.status };
    },

    async getCreationLimit(accessToken) {
      const response = await send(
        await serviceUrl('/creation-limit'),
        { headers: { Authorization: `Bearer ${accessToken}` } },
        { notFoundOk: true },
      );
      if (response.status === 404) {
        return undefined;
      }
      const { limit, used, remaining } = (await response.json()) as CreationLimit;
      return { limit, used, remaining };
    },
  };
}
