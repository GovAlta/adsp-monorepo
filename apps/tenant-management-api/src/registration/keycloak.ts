import type KcAdminClient from '@keycloak/keycloak-admin-client';
import type ClientRepresentation from '@keycloak/keycloak-admin-client/lib/defs/clientRepresentation';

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
  createClient(representation: ClientRepresentation): Promise<RealmClient>;
  createClientRole(id: string, name: string): Promise<void>;
}

export type CreateRegistrationKeycloak = (realm: string, bearer: string) => RegistrationKeycloak;

export type KeycloakOperation = 'read' | 'create';

export class KeycloakAccessError extends Error {
  constructor(public operation: KeycloakOperation = 'read') {
    super(
      operation === 'read'
        ? 'Keycloak refused to show the clients of the realm to this user.'
        : 'Keycloak refused to create a client or a client role for this user.',
    );
    Object.setPrototypeOf(this, KeycloakAccessError.prototype);
  }
}

export class KeycloakConflictError extends Error {
  constructor() {
    super('Keycloak already has the client or the client role.');
    Object.setPrototypeOf(this, KeycloakConflictError.prototype);
  }
}

async function withStatusCheck<T>(operation: KeycloakOperation, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (status === 401 || status === 403) {
      throw new KeycloakAccessError(operation);
    }
    if (status === 409) {
      throw new KeycloakConflictError();
    }
    throw err;
  }
}

export const toRealmClient = ({
  id,
  clientId,
  name,
  bearerOnly,
  protocol,
  standardFlowEnabled,
  implicitFlowEnabled,
  serviceAccountsEnabled,
}: ClientRepresentation): RealmClient => ({
  id,
  clientId,
  name,
  bearerOnly: !!bearerOnly,
  protocol: protocol ?? 'openid-connect',
  standardFlowEnabled: standardFlowEnabled ?? true,
  implicitFlowEnabled: !!implicitFlowEnabled,
  serviceAccountsEnabled: !!serviceAccountsEnabled,
});

export function toRegistrationKeycloak(client: Pick<KcAdminClient, 'clients'>): RegistrationKeycloak {
  return {
    listClients: () => withStatusCheck('read', async () => (await client.clients.find()).map(toRealmClient)),
    listClientRoles: (id) =>
      withStatusCheck('read', async () => (await client.clients.listRoles({ id })).map(({ name }) => name)),
    createClient: (representation) =>
      withStatusCheck('create', async () => {
        const { id } = await client.clients.create(representation);
        return toRealmClient({ ...representation, id });
      }),
    createClientRole: (id, name) =>
      withStatusCheck('create', async () => {
        await client.clients.createRole({ id, name });
      }),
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
