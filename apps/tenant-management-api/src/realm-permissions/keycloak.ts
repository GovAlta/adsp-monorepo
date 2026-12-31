import axios from 'axios';
import type { CreateRealmReader, KcClient, KcGroup, KcRole, KcUser, RealmReader } from './keycloak.types';
export type { CreateRealmReader, KcClient, KcGroup, KcRole, KcUser, RealmReader } from './keycloak.types';

const RETRY_ATTEMPTS = 3;
const NETWORK_ERROR = /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|socket hang up/i;
// Renew the token this long before it expires; master tokens are short-lived and a large realm can outlast one.
const TOKEN_RENEW_MS = 10_000;
// A hung request would hold the run open forever, and every later run would be skipped as still in progress.
const REQUEST_TIMEOUT_MS = 30_000;

/**
 * Status, Keycloak error and request path; never the request body, which carries the client secret. Never throws, since
 * it runs in catch blocks.
 */
export function describeKeycloakError(err: unknown): string {
  try {
    if (!axios.isAxiosError(err)) {
      return err instanceof Error ? `${err.name}: ${err.message}` : `${err}`;
    }
    const data = err.response?.data as { error?: string; errorMessage?: string } | undefined;
    const detail = data?.error ?? data?.errorMessage ?? (err.response ? undefined : err.message);
    const status = err.response?.status ?? err.code;
    let path: string | undefined;
    if (err.config?.url) {
      try {
        path = new URL(err.config.url, err.config.baseURL).pathname;
      } catch {
        path = err.config.url.split('?')[0];
      }
    }
    return [status, detail, path && `(${err.config?.method?.toUpperCase()} ${path})`].filter(Boolean).join(' ');
  } catch {
    return 'unknown error (the error could not be described)';
  }
}

function isTransient(err: unknown): boolean {
  if (!axios.isAxiosError(err)) {
    return false;
  }
  const status = err.response?.status;
  return status ? status >= 500 || status === 429 : NETWORK_ERROR.test(`${err.code} ${err.message}`);
}

async function withRetry<T>(operation: () => Promise<T>, delayMs: number): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (err) {
      if (attempt >= RETRY_ATTEMPTS || !isTransient(err)) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
}

export interface RealmReaderFactoryProps {
  keycloakRootUrl: string;
  clientId: string;
  clientSecret: string;
  scopePrefix: string;
  pageSize?: number;
  retryDelayMs?: number;
}

/**
 * Signs in to master as the realm permissions monitor, a service account with "Full scope allowed" off, asking only
 * for the realm's `<scopePrefix><realm>` scope (view-users, view-clients and view-realm of that realm). Read only.
 */
export function createRealmReaderFactory({
  keycloakRootUrl,
  clientId,
  clientSecret,
  scopePrefix,
  pageSize = 100,
  retryDelayMs = 2000,
}: RealmReaderFactoryProps): CreateRealmReader {
  const root = keycloakRootUrl.replace(/\/+$/, '');
  const tokenUrl = `${root}/auth/realms/master/protocol/openid-connect/token`;

  return async (realm: string): Promise<RealmReader> => {
    let token: string;
    let expiresAt = 0;
    const signIn = async () => {
      const body = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
        scope: `${scopePrefix}${realm}`,
      });
      const { data } = await axios.post<{ access_token: string; expires_in: number }>(tokenUrl, body.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: REQUEST_TIMEOUT_MS,
      });
      token = data.access_token;
      expiresAt = Date.now() + data.expires_in * 1000;
    };
    const currentToken = async () => {
      if (Date.now() >= expiresAt - TOKEN_RENEW_MS) {
        await signIn();
      }
      return token;
    };
    await signIn();

    const base = `${root}/auth/admin/realms/${encodeURIComponent(realm)}`;
    const get = <T>(path: string, params?: Record<string, unknown>) =>
      withRetry(async () => {
        const { data } = await axios.get<T>(`${base}${path}`, {
          headers: { Authorization: `Bearer ${await currentToken()}` },
          timeout: REQUEST_TIMEOUT_MS,
          params,
        });
        return data;
      }, retryDelayMs);
    const all = async <T>(path: string, params: Record<string, unknown> = {}): Promise<T[]> => {
      const items: T[] = [];
      for (let first = 0; ; first += pageSize) {
        const page = (await get<T[]>(path, { ...params, first, max: pageSize })) ?? [];
        items.push(...page);
        if (page.length < pageSize) {
          return items;
        }
      }
    };
    const name = (value: string) => encodeURIComponent(value);

    return {
      async getDefaultRole() {
        const representation = await get<{ defaultRole?: { id: string; name: string } }>('');
        if (!representation?.defaultRole?.id) {
          throw new Error('The realm representation has no default role; the scope may lack view-realm.');
        }
        return representation.defaultRole;
      },
      listClients: () => all<KcClient>('/clients'),
      listRealmRoles: () => all<KcRole>('/roles', { briefRepresentation: true }),
      listClientRoles: (clientUuid) => all<KcRole>(`/clients/${clientUuid}/roles`, { briefRepresentation: true }),
      getComposites: async (roleId) => (await get<KcRole[]>(`/roles-by-id/${roleId}/composites`)) ?? [],
      listRealmRoleUsers: (roleName) => all<KcUser>(`/roles/${name(roleName)}/users`, { briefRepresentation: false }),
      listRealmRoleGroups: (roleName) => all<KcGroup>(`/roles/${name(roleName)}/groups`, { briefRepresentation: true }),
      listClientRoleUsers: (clientUuid, roleName) =>
        all<KcUser>(`/clients/${clientUuid}/roles/${name(roleName)}/users`, { briefRepresentation: false }),
      listClientRoleGroups: (clientUuid, roleName) =>
        all<KcGroup>(`/clients/${clientUuid}/roles/${name(roleName)}/groups`, { briefRepresentation: true }),
      listSubGroups: (groupId) => all<KcGroup>(`/groups/${groupId}/children`, { briefRepresentation: true }),
      listGroupMembers: (groupId) => all<KcUser>(`/groups/${groupId}/members`, { briefRepresentation: false }),
    };
  };
}
