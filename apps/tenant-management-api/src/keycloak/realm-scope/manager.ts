import { InvalidOperationError, NotFoundError } from '@core-services/core-common';
import type KeycloakAdminClient from '@keycloak/keycloak-admin-client';
import type RoleRepresentation from '@keycloak/keycloak-admin-client/lib/defs/roleRepresentation';
import { Logger } from 'winston';
import { createRealmScopeConfig, MASTER_REALM } from '../configuration';
import { isConflictError } from './errors';
import { ScopeDefinition, ScopeManager, ScopeRoleMapping } from './types';

const LOG_CONTEXT = { context: 'ScopeManager' };
const realm = MASTER_REALM;

const toMapping = ({ id, name }: RoleRepresentation) => ({ id, name });

async function findClient(client: KeycloakAdminClient, clientId: string) {
  const [found] = await client.clients.find({ realm, clientId });
  return found;
}

async function findOrCreateScope(client: KeycloakAdminClient, name: string): Promise<string> {
  const existing = await client.clientScopes.findOneByName({ realm, name });
  if (existing) {
    return existing.id;
  }

  try {
    const { id } = await client.clientScopes.create({ realm, ...createRealmScopeConfig(name) });
    if (id) {
      return id;
    }
  } catch (err) {
    // Another replica created it first.
    if (!isConflictError(err)) {
      throw err;
    }
  }

  const created = await client.clientScopes.findOneByName({ realm, name });
  if (!created) {
    throw new InvalidOperationError(`Client scope '${name}' could not be created.`);
  }
  return created.id;
}

async function resolveClientRoles(
  client: KeycloakAdminClient,
  sourceId: string,
  roles: ScopeRoleMapping['roles'],
): Promise<RoleRepresentation[]> {
  if (roles === '*') {
    return client.clients.listRoles({ realm, id: sourceId });
  }
  const found = await Promise.all(roles.map((roleName) => client.clients.findRole({ realm, id: sourceId, roleName })));
  return found.filter((role): role is RoleRepresentation => !!role);
}

export function createScopeManager(
  logger: Logger,
  createSetupClient: () => Promise<KeycloakAdminClient>,
): ScopeManager {
  return {
    async ensure({ name, attachTo, clientRoles, realmRoles = [] }: ScopeDefinition): Promise<void> {
      const client = await createSetupClient();
      const target = await findClient(client, attachTo);
      if (!target) {
        throw new NotFoundError('client', attachTo);
      }

      // Resolved before the scope is created, so a missing client leaves no empty scope behind.
      const clientMappings: { sourceId: string; wanted: RoleRepresentation[] }[] = [];
      for (const mapping of clientRoles) {
        const source = await findClient(client, mapping.client);
        if (!source) {
          throw new NotFoundError('client', mapping.client);
        }
        clientMappings.push({
          sourceId: source.id,
          wanted: await resolveClientRoles(client, source.id, mapping.roles),
        });
      }

      const scopeId = await findOrCreateScope(client, name);

      for (const { sourceId, wanted } of clientMappings) {
        const mapped = new Set(
          (await client.clientScopes.listClientScopeMappings({ realm, id: scopeId, client: sourceId })).map(
            ({ id }) => id,
          ),
        );
        const missing = wanted.filter(({ id }) => !mapped.has(id));
        if (missing.length > 0) {
          await client.clientScopes.addClientScopeMappings(
            { realm, id: scopeId, client: sourceId },
            missing.map(toMapping),
          );
        }
      }

      if (realmRoles.length > 0) {
        const found = await Promise.all(
          realmRoles.map((roleName) => client.roles.findOneByName({ realm, name: roleName })),
        );
        const wanted = found.filter((role): role is RoleRepresentation => !!role);
        const mapped = new Set(
          (await client.clientScopes.listRealmScopeMappings({ realm, id: scopeId })).map(({ id }) => id),
        );
        const missing = wanted.filter(({ id }) => !mapped.has(id));
        if (missing.length > 0) {
          await client.clientScopes.addRealmScopeMappings({ realm, id: scopeId }, missing.map(toMapping));
        }
      }

      const optional = await client.clients.listOptionalClientScopes({ realm, id: target.id });
      if (!optional.some(({ id }) => id === scopeId)) {
        await client.clients.addOptionalClientScope({ realm, id: target.id, clientScopeId: scopeId });
      }

      logger.debug(`Ensured client scope '${name}' on client '${attachTo}'.`, LOG_CONTEXT);
    },

    async remove(...definitions: Pick<ScopeDefinition, 'name'>[]): Promise<void> {
      const client = await createSetupClient();
      for (const { name } of definitions) {
        const scope = await client.clientScopes.findOneByName({ realm, name });
        if (!scope) {
          continue;
        }

        // Deleting the scope also removes it from the clients it is assigned to.
        await client.clientScopes.del({ realm, id: scope.id });
        logger.info(`Deleted client scope '${name}'.`, LOG_CONTEXT);
      }
    },
  };
}
