import type KcAdminClient from '@keycloak/keycloak-admin-client';

/**
 * Creates one-use initial access tokens with the unified workspace registrar, a master realm service account with
 * "Full scope allowed" off. Each sign in asks for one realm's `<prefix><realm>` scope, so a token only ever holds
 * manage-clients of that realm and stays the same size however many realms exist.
 */
export function createInitialAccessTokenFactory(
  signIn: (scopes: string[]) => Promise<KcAdminClient>,
  scopePrefix: string,
): (realm: string) => Promise<string> {
  return async (realm) => {
    const client = await signIn([`${scopePrefix}${realm}`]);
    const { token } = await client.realms.createClientsInitialAccess({ realm }, { count: 1, expiration: 300 });
    return token;
  };
}
