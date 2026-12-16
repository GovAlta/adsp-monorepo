import type KeycloakAdminClient from '@keycloak/keycloak-admin-client';
import { isInvalidScopeError } from './errors';
import { ScopeManager, ScopedClientFactory, ScopeDefinition } from './types';

interface ScopedClientFactoryOptions {
  manager: ScopeManager;
  createClient: (scopes?: string[]) => Promise<KeycloakAdminClient>;
}

export function createScopedClientFactory({ manager, createClient }: ScopedClientFactoryOptions): ScopedClientFactory {
  return {
    base: () => createClient(),

    async withScopes(...definitions: ScopeDefinition[]): Promise<KeycloakAdminClient> {
      if (definitions.length === 0) {
        return createClient();
      }

      const scopes = definitions.map(({ name }) => name);
      try {
        return await createClient(scopes);
      } catch (err) {
        if (!isInvalidScopeError(err)) {
          throw err;
        }
        // Missing, or not yet visible on the Keycloak node that served the token request.
        for (const definition of definitions) {
          await manager.ensure(definition);
        }
        return await createClient(scopes);
      }
    },
  };
}
