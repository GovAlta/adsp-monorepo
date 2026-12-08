import type KeycloakAdminClient from '@keycloak/keycloak-admin-client';
import { createInitialAccessTokenFactory } from './registrar';

describe('createInitialAccessTokenFactory', () => {
  const createClientsInitialAccess = jest.fn();
  const signIn = jest.fn(async () => ({ realms: { createClientsInitialAccess } }) as unknown as KeycloakAdminClient);

  beforeEach(() => {
    signIn.mockClear();
    createClientsInitialAccess.mockReset();
  });

  it("signs in with only the realm's scope, so the token holds one realm's roles however many realms exist", async () => {
    createClientsInitialAccess.mockResolvedValueOnce({ token: 'initial-access' });
    const createInitialAccessToken = createInitialAccessTokenFactory(signIn, 'unified-workspace-registrar-');

    await createInitialAccessToken('realm-a');

    expect(signIn).toHaveBeenCalledWith(['unified-workspace-registrar-realm-a']);
  });

  it('creates a one-use token in the realm that expires in 5 minutes', async () => {
    createClientsInitialAccess.mockResolvedValueOnce({ token: 'initial-access' });
    const createInitialAccessToken = createInitialAccessTokenFactory(signIn, 'unified-workspace-registrar-');

    expect(await createInitialAccessToken('realm-a')).toBe('initial-access');
    expect(createClientsInitialAccess).toHaveBeenCalledWith({ realm: 'realm-a' }, { count: 1, expiration: 300 });
  });
});
