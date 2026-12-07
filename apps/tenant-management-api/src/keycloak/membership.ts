import type KcAdminClient from '@keycloak/keycloak-admin-client';
import type MappingsRepresentation from '@keycloak/keycloak-admin-client/lib/defs/mappingsRepresentation';
import { Logger } from 'winston';
import { MembershipReader } from '../tenant';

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
  async function findRoles(client: KcAdminClient, realm: string, coreUserId: string): Promise<string[] | null> {
    const [user] = await client.users.find({
      realm,
      idpAlias: CORE_IDP_ALIAS,
      idpUserId: coreUserId,
      briefRepresentation: true,
    });
    if (!user?.enabled) {
      return null;
    }
    return toRoleNames(realm, await client.users.listRoleMappings({ realm, id: user.id }));
  }

  async function readBatch(coreUserId: string, realms: string[]): Promise<[string, string[]][]> {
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
        return (await Promise.all(realms.map((realm) => readBatch(coreUserId, [realm])))).flat();
      }
      logger.warn(`Skipped memberships in realm '${realms[0]}': ${err.message}`, LOG_CONTEXT);
      return [];
    }

    const results = await Promise.all(
      realms.map(async (realm): Promise<[string, string[]][]> => {
        try {
          const roles = await findRoles(client, realm, coreUserId);
          return roles ? [[realm, roles]] : [];
        } catch (err) {
          logger.warn(`Skipped memberships in realm '${realm}': ${err.message}`, LOG_CONTEXT);
          return [];
        }
      }),
    );
    return results.flat();
  }

  return {
    async findMemberships(coreUserId, realms) {
      const memberships: Record<string, string[]> = {};
      for (let i = 0; i < realms.length; i += batchSize) {
        for (const [realm, roles] of await readBatch(coreUserId, realms.slice(i, i + batchSize))) {
          memberships[realm] = roles;
        }
      }
      return memberships;
    },
  };
}
