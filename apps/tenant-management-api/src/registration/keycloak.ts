import type KcAdminClient from '@keycloak/keycloak-admin-client';

// The admin client package is ESM only; see ../keycloak/index.ts.
const dynamicImport = async (packageName: string) => new Function(`return import('${packageName}')`)();

export interface RealmClient {
  id: string;
  clientId: string;
  name?: string;
  bearerOnly: boolean;
  protocol: string;
  standardFlowEnabled: boolean;
  implicitFlowEnabled: boolean;
  serviceAccountsEnabled: boolean;
}

export interface RegistrationKeycloak {
  listClients(): Promise<RealmClient[]>;
  listClientRoles(id: string): Promise<string[]>;
}

export type CreateRegistrationKeycloak = (realm: string, bearer: string) => RegistrationKeycloak;

export class KeycloakAccessError extends Error {
  constructor() {
    super('Keycloak refused to show the clients of the realm to this user.');
    Object.setPrototypeOf(this, KeycloakAccessError.prototype);
  }
}

async function withAccessCheck<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (status === 401 || status === 403) {
      throw new KeycloakAccessError();
    }
    throw err;
  }
}

export function toRegistrationKeycloak(client: Pick<KcAdminClient, 'clients'>): RegistrationKeycloak {
  return {
    listClients: () =>
      withAccessCheck(async () =>
        (await client.clients.find()).map(
          ({
            id,
            clientId,
            name,
            bearerOnly,
            protocol,
            standardFlowEnabled,
            implicitFlowEnabled,
            serviceAccountsEnabled,
          }) => ({
            id,
            clientId,
            name,
            bearerOnly: !!bearerOnly,
            protocol: protocol ?? 'openid-connect',
            standardFlowEnabled: standardFlowEnabled ?? true,
            implicitFlowEnabled: !!implicitFlowEnabled,
            serviceAccountsEnabled: !!serviceAccountsEnabled,
          }),
        ),
      ),
    listClientRoles: (id) =>
      withAccessCheck(async () => (await client.clients.listRoles({ id })).map(({ name }) => name)),
  };
}

/**
 * Creates Keycloak clients that act with the signed-in admin's own token, so Keycloak enforces that admin's
 * permissions and the API holds no realm credential.
 */
export async function createRegistrationKeycloakFactory(keycloakRootUrl: string): Promise<CreateRegistrationKeycloak> {
  const Client: typeof KcAdminClient = (await dynamicImport('@keycloak/keycloak-admin-client')).default;
  return (realm, bearer) => {
    const client = new Client({ baseUrl: `${keycloakRootUrl}/auth`, realmName: realm });
    client.setAccessToken(bearer);
    return toRegistrationKeycloak(client);
  };
}
