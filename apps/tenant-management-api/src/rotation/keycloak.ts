import { RotationKeycloakClient } from '@core-services/client-secret-rotation';
import type KcAdminClient from '@keycloak/keycloak-admin-client';
import axios from 'axios';
import type { Logger } from 'winston';
import type {
  BrokerClientRepresentation,
  CoreClientSecretRotationClient,
  IdentityProviderRepresentation,
} from './keycloak.types';
export type {
  BrokerClientRepresentation,
  CoreClientSecretRotationClient,
  IdentityProviderRepresentation,
} from './keycloak.types';

// The admin client package is ESM only; see ../keycloak/index.ts.
const dynamicImport = async (packageName: string) => new Function(`return import('${packageName}')`)();

/**
 * Creates Keycloak clients that act with the signed-in admin's own token, so Keycloak enforces that admin's
 * permissions and the API holds no realm-admin credential for rotation.
 */
export async function createRotationKeycloakFactory(
  keycloakRootUrl: string,
): Promise<(realm: string, bearer: string) => RotationKeycloakClient> {
  const Client: typeof KcAdminClient = (await dynamicImport('@keycloak/keycloak-admin-client')).default;
  return (realm, bearer) => {
    const client = new Client({ baseUrl: `${keycloakRootUrl}/auth`, realmName: realm });
    client.setAccessToken(bearer);
    return new RotationKeycloakClient(client);
  };
}

/**
 * Creates a Keycloak client for the scheduled notifier. It signs in as a dedicated service account in the master
 * realm. The account holds the master admin role but has "Full scope allowed" off, so each token carries only the
 * roles of the realm's optional client scope (`<scopePrefix><realm>`). That keeps the token small however many realms
 * exist. It signs in again on every call so a long interval between runs never leaves it with an expired token.
 */
export async function createRotationServiceAccountFactory(
  keycloakRootUrl: string,
  clientId: string,
  clientSecret: string,
  scopePrefix: string,
): Promise<(realm: string) => Promise<RotationKeycloakClient>> {
  const Client: typeof KcAdminClient = (await dynamicImport('@keycloak/keycloak-admin-client')).default;
  return async (realm) => {
    const client = new Client({ baseUrl: `${keycloakRootUrl}/auth`, realmName: 'master' });
    await client.auth({ grantType: 'client_credentials', clientId, clientSecret, scopes: [`${scopePrefix}${realm}`] });
    return new RotationKeycloakClient(client);
  };
}

export interface CoreClientSecretRotationClients {
  // Master client with view-clients and manage-clients on master-realm; only creates and removes the realm's scope.
  scopeAdminClientId: string;
  scopeAdminClientSecret: string;
  // Master client with "Full scope allowed" off; rotates with a token limited to the realm's scope.
  rotationClientId: string;
  rotationClientSecret: string;
}

/**
 * Creates the Keycloak client for the core broker secret rotation job. The scope admin client makes sure the realm's
 * broker-rotation-<realm> scope exists and is attached to the rotation client; the rotation client then signs in with
 * only that scope. It signs in again per realm so a long run never uses an expired token.
 */
export async function createCoreClientSecretRotationFactory(
  keycloakRootUrl: string,
  { scopeAdminClientId, scopeAdminClientSecret, rotationClientId, rotationClientSecret }: CoreClientSecretRotationClients,
  logger: Logger,
  loadClient: () => Promise<typeof KcAdminClient> = async () =>
    (await dynamicImport('@keycloak/keycloak-admin-client')).default,
): Promise<(realm: string) => Promise<CoreClientSecretRotationClient>> {
  const logContext = { context: 'BrokerSecretRotationJob' };
  const masterRealm = 'master';
  const coreRealmClient = 'core-realm';
  const scopePrefix = 'broker-rotation-';
  const coreRealmRoleNames = ['view-clients', 'query-clients', 'manage-clients'];
  const tenantRealmRoleNames = ['view-identity-providers', 'manage-identity-providers'];

  const findClient = async (client: KcAdminClient, lookupClientId: string) => {
    const [entry] = await client.clients.find({ realm: masterRealm, clientId: lookupClientId });
    return entry ?? null;
  };

  const addScopeMappings = async (
    client: KcAdminClient,
    scopeId: string,
    realmClientId: string,
    roleNames: string[],
  ): Promise<void> => {
    const realmClient = await findClient(client, realmClientId);
    if (!realmClient?.id) {
      throw new Error(`Client '${realmClientId}' not found in master realm.`);
    }

    const roles = (
      await Promise.all(
        roleNames.map((roleName) => client.clients.findRole({ realm: masterRealm, id: realmClient.id, roleName })),
      )
    ).filter((role): role is { id: string; name: string } => !!role?.id && !!role?.name);

    // A partial mapping would leave the scope permanently incomplete, so fail instead.
    if (roles.length !== roleNames.length) {
      throw new Error(`Roles of '${realmClientId}' not found in master realm: expected ${roleNames.join(', ')}.`);
    }

    await client.clientScopes.addClientScopeMappings(
      { realm: masterRealm, id: scopeId, client: realmClient.id },
      roles.map(({ id, name }) => ({ id, name })),
    );
  };

  // Creates the realm's scope once; its mappings are not added again. An existing scope is attached to the rotation
  // client when it isn't, since signing in with an unattached scope gives a token without the roles.
  const ensureBrokerRotationScope = async (client: KcAdminClient, realm: string): Promise<string> => {
    const name = `${scopePrefix}${realm}`;
    const label = `BROKER-SECRET-ROTATION [${realm}]:`;

    const rotationClient = await findClient(client, rotationClientId);
    if (!rotationClient?.id) {
      throw new Error(`Rotation client '${rotationClientId}' not found in master realm.`);
    }

    const existing = await client.clientScopes.findOneByName({ realm: masterRealm, name });
    if (existing?.id) {
      const attached = await client.clients.listOptionalClientScopes({ realm: masterRealm, id: rotationClient.id });
      if (attached.some(({ id }) => id === existing.id)) {
        logger.debug(`${label} Scope '${name}' already exists and is attached to '${rotationClientId}'.`, logContext);
      } else {
        await client.clients.addOptionalClientScope({
          realm: masterRealm,
          id: rotationClient.id,
          clientScopeId: existing.id,
        });
        logger.info(`${label} Attached the existing scope '${name}' to '${rotationClientId}'.`, logContext);
      }
      return name;
    }

    logger.info(`${label} Scope '${name}' is missing; creating it.`, logContext);
    await client.clientScopes.create({
      realm: masterRealm,
      name,
      protocol: 'openid-connect',
      attributes: { 'include.in.token.scope': 'false', 'display.on.consent.screen': 'false' },
    });

    try {
      const scope = await client.clientScopes.findOneByName({ realm: masterRealm, name });
      if (!scope?.id) {
        throw new Error(`Failed to load broker rotation scope '${name}' after creation.`);
      }

      await addScopeMappings(client, scope.id, coreRealmClient, coreRealmRoleNames);
      await addScopeMappings(client, scope.id, `${realm}-realm`, tenantRealmRoleNames);
      await client.clients.addOptionalClientScope({
        realm: masterRealm,
        id: rotationClient.id,
        clientScopeId: scope.id,
      });
      logger.info(
        `${label} Created scope '${name}' with its role mappings and attached it to '${rotationClientId}'.`,
        logContext,
      );
    } catch (err) {
      // Remove the half-built scope; otherwise the next run would find it and treat it as complete.
      logger.warn(`${label} Creating scope '${name}' failed; removing the incomplete scope: ${err}`, logContext);
      await client.clientScopes.delByName({ realm: masterRealm, name }).catch((deleteErr) => {
        logger.error(`${label} Unable to remove incomplete scope '${name}': ${deleteErr}`, logContext);
      });
      throw err;
    }

    return name;
  };

  const Client = await loadClient();
  return async (realm) => {
    const scopeAdmin = new Client({ baseUrl: `${keycloakRootUrl}/auth`, realmName: masterRealm });
    await scopeAdmin.auth({
      grantType: 'client_credentials',
      clientId: scopeAdminClientId,
      clientSecret: scopeAdminClientSecret,
    });
    const scopeName = await ensureBrokerRotationScope(scopeAdmin, realm);

    const client = new Client({ baseUrl: `${keycloakRootUrl}/auth`, realmName: masterRealm });
    await client.auth({
      grantType: 'client_credentials',
      clientId: rotationClientId,
      clientSecret: rotationClientSecret,
      scopes: [scopeName],
    });

    const adminUrl = `${keycloakRootUrl}/auth/admin`;
    const headers = () => ({ Authorization: `Bearer ${client.accessToken}` });

    return {
      async findBrokerClient(clientName) {
        const { data } = await axios.get<BrokerClientRepresentation[]>(`${adminUrl}/realms/core/clients`, {
          headers: headers(),
          params: { clientId: clientName },
        });
        return data.find((entry) => entry.clientId === clientName) ?? null;
      },
      async getCoreIdentityProvider() {
        const { data } = await axios.get<IdentityProviderRepresentation>(
          `${adminUrl}/realms/${realm}/identity-provider/instances/core`,
          { headers: headers() },
        );
        return data ?? null;
      },
      async rotateBrokerSecret(clientUuid) {
        await axios.post(`${adminUrl}/realms/core/clients/${clientUuid}/client-secret`, null, { headers: headers() });
      },
      async getBrokerSecret(clientUuid) {
        const { data } = await axios.get<{ value?: string }>(
          `${adminUrl}/realms/core/clients/${clientUuid}/client-secret`,
          {
            headers: headers(),
          },
        );
        return data?.value ?? null;
      },
      async updateCoreIdentityProvider(idp) {
        await axios.put(`${adminUrl}/realms/${realm}/identity-provider/instances/core`, idp, { headers: headers() });
      },
      async invalidateRotatedBrokerSecret(clientUuid) {
        await axios.delete(`${adminUrl}/realms/core/clients/${clientUuid}/client-secret/rotated`, {
          headers: headers(),
        });
      },
    };
  };
}
