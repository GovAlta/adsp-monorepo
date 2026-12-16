import type KeycloakAdminClient from '@keycloak/keycloak-admin-client';

export interface ScopeRoleMapping {
  // Master realm client that holds the roles, e.g. `<realm>-realm` or `core-realm`.
  client: string;
  // '*' maps every role of the client.
  roles: string[] | '*';
}

/**
 * An optional client scope in the master realm. A token that requests it carries only the roles mapped here that the
 * requesting client's service account also holds.
 */
export interface ScopeDefinition {
  name: string;
  // Master realm client the scope is attached to as an optional scope.
  attachTo: string;
  clientRoles: ScopeRoleMapping[];
  realmRoles?: string[];
}

export interface ScopeManager {
  // Creates the scope, or adds whatever mappings or attachment it is missing.
  ensure(definition: ScopeDefinition): Promise<void>;
  // Deletes the scopes, which also unassigns them from their clients; skips any that don't exist.
  remove(...definitions: Pick<ScopeDefinition, 'name'>[]): Promise<void>;
}

export interface ScopedClientFactory {
  // Token with only the client's default scopes.
  base(): Promise<KeycloakAdminClient>;
  // Token with the given scopes; a scope Keycloak rejects as invalid is ensured, then the request is retried once.
  withScopes(...definitions: ScopeDefinition[]): Promise<KeycloakAdminClient>;
}
