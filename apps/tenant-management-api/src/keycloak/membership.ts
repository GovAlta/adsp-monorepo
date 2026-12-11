import type KcAdminClient from '@keycloak/keycloak-admin-client';
import type MappingsRepresentation from '@keycloak/keycloak-admin-client/lib/defs/mappingsRepresentation';
import { Logger } from 'winston';
import { Membership, MembershipReader } from '../tenant';

const LOG_CONTEXT = { context: 'MembershipReader' };
const CORE_IDP_ALIAS = 'core';
const KEYCLOAK_BUILT_IN_ROLES = ['offline_access', 'uma_authorization'];

/**
 * Realm roles and ADSP client roles (`<clientId>:<role>`) from a user's direct role mappings. Keycloak's built-in
 * roles and the clients of other products, such as realm-management, are left out.
 */
export function toRoleNames(
  realm: string,
  { realmMappings = [], clientMappings = {} }: MappingsRepresentation,
): string[] {
  const realmRoles = realmMappings
    .map(({ name }) => name)
    .filter((name) => !KEYCLOAK_BUILT_IN_ROLES.includes(name) && name !== `default-roles-${realm}`);
  const clientRoles = Object.entries(clientMappings)
    .filter(([clientId]) => clientId.startsWith('urn:ads:'))
    .flatMap(([clientId, { mappings = [] }]) => mappings.map(({ name }) => `${clientId}:${name}`));
  return [...realmRoles, ...clientRoles];
}

export function createMembershipReader(
  logger: Logger,
  signIn: (realms: string[]) => Promise<KcAdminClient>,
  batchSize = 20,
): MembershipReader {
  // Effective roles of one client, `<clientId>:<role>`; none where the realm doesn't have the client.
  async function findClientRoles(client: KcAdminClient, realm: string, userId: string, clientId: string) {
    const [target] = await client.clients.find({ realm, clientId });
    if (!target) {
      // Also what a reader without view-clients gets: Keycloak leaves out the clients the caller may not view.
      logger.debug(`Client '${clientId}' not found in realm '${realm}'; no effective roles added.`, LOG_CONTEXT);
      return [];
    }
    const roles = await client.users.listCompositeClientRoleMappings({ realm, id: userId, clientUniqueId: target.id });
    return roles.map(({ name }) => `${clientId}:${name}`);
  }

  async function findMembership(
    client: KcAdminClient,
    realm: string,
    coreUserId: string,
    clientId?: string,
  ): Promise<Membership | null> {
    const [user] = await client.users.find({
      realm,
      idpAlias: CORE_IDP_ALIAS,
      idpUserId: coreUserId,
      briefRepresentation: true,
    });
    if (!user?.enabled) {
      return null;
    }
    const roles = toRoleNames(realm, await client.users.listRoleMappings({ realm, id: user.id }));
    if (clientId) {
      const effectiveRoles = await findClientRoles(client, realm, user.id, clientId);
      roles.push(...effectiveRoles.filter((role) => !roles.includes(role)));
    }
    return { userId: user.id, roles };
  }

  async function readBatch(coreUserId: string, realms: string[], clientId?: string): Promise<[string, Membership][]> {
    let client: KcAdminClient;
    try {
      client = await signIn(realms);
    } catch (err) {
      // Bad credentials fail every realm, so stop rather than retry each one.
      if (err.response?.status === 401) {
        throw err;
      }
      // A realm without its scope fails the whole token request; retry one by one so it doesn't hide the others.
      if (realms.length > 1) {
        return (await Promise.all(realms.map((realm) => readBatch(coreUserId, [realm], clientId)))).flat();
      }
      logger.warn(`Skipped memberships in realm '${realms[0]}': ${err.message}`, LOG_CONTEXT);
      return [];
    }

    const results = await Promise.all(
      realms.map(async (realm): Promise<[string, Membership][]> => {
        try {
          const membership = await findMembership(client, realm, coreUserId, clientId);
          return membership ? [[realm, membership]] : [];
        } catch (err) {
          logger.warn(`Skipped memberships in realm '${realm}': ${err.message}`, LOG_CONTEXT);
          return [];
        }
      }),
    );
    return results.flat();
  }

  return {
    async findMemberships(coreUserId, realms, clientId) {
      const memberships: Record<string, Membership> = {};
      for (let i = 0; i < realms.length; i += batchSize) {
        for (const [realm, membership] of await readBatch(coreUserId, realms.slice(i, i + batchSize), clientId)) {
          memberships[realm] = membership;
        }
      }
      return memberships;
    },
  };
}
