import type Keycloak from 'keycloak-js';
import { CoreSessionExpiredError, createCoreSessionClient, hasAdspAdmin } from './coreSession';

describe('coreSession', () => {
  const config = { url: 'https://access.example', clientId: 'urn:ads:platform:tenant-admin-app' };

  const fakeKeycloak = (overrides: Record<string, unknown> = {}) =>
    ({
      init: jest.fn().mockResolvedValue(true),
      authenticated: true,
      token: 'core-token',
      tokenParsed: { sub: 'u-1', name: 'Jane Admin' },
      realmAccess: { roles: ['adsp-admin', 'offline_access'] },
      resourceAccess: {},
      updateToken: jest.fn().mockResolvedValue(true),
      login: jest.fn().mockResolvedValue(undefined),
      ...overrides,
    }) as unknown as Keycloak;

  describe('check', () => {
    it('signs in silently to the core realm and returns the session', async () => {
      const keycloak = fakeKeycloak();
      const createKeycloak = jest.fn(() => keycloak);

      const session = await createCoreSessionClient(config, createKeycloak).check();

      expect(createKeycloak).toHaveBeenCalledWith({ ...config, realm: 'core' });
      expect(keycloak.init).toHaveBeenCalledWith({
        onLoad: 'check-sso',
        silentCheckSsoRedirectUri: `${window.location.origin}/silent-check-sso.html`,
        silentCheckSsoFallback: false,
        responseMode: 'query',
      });
      expect(session).toEqual({
        token: 'core-token',
        roles: ['adsp-admin', 'offline_access'],
        userId: 'u-1',
        userName: 'Jane Admin',
      });
    });

    it('returns null when there is no core session', async () => {
      const keycloak = fakeKeycloak({ authenticated: false, init: jest.fn().mockResolvedValue(false) });

      expect(await createCoreSessionClient(config, () => keycloak).check()).toBeNull();
    });

    it('initializes Keycloak once', async () => {
      const keycloak = fakeKeycloak();
      const client = createCoreSessionClient(config, () => keycloak);

      await client.check();
      await client.check();

      expect(keycloak.init).toHaveBeenCalledTimes(1);
    });
  });

  describe('getToken', () => {
    it('refreshes the token and returns it', async () => {
      const keycloak = fakeKeycloak();
      (keycloak.updateToken as jest.Mock).mockImplementationOnce(async () => {
        (keycloak as unknown as { token: string }).token = 'refreshed-token';
        return true;
      });

      const token = await createCoreSessionClient(config, () => keycloak).getToken();

      expect(keycloak.updateToken).toHaveBeenCalledWith(30);
      expect(token).toBe('refreshed-token');
    });

    it('throws CoreSessionExpiredError when the refresh fails', async () => {
      const keycloak = fakeKeycloak({ updateToken: jest.fn().mockRejectedValue(true) });

      await expect(createCoreSessionClient(config, () => keycloak).getToken()).rejects.toBeInstanceOf(
        CoreSessionExpiredError,
      );
    });

    it('throws CoreSessionExpiredError when there is no core session', async () => {
      const keycloak = fakeKeycloak({ authenticated: false });

      await expect(createCoreSessionClient(config, () => keycloak).getToken()).rejects.toBeInstanceOf(
        CoreSessionExpiredError,
      );
    });
  });

  describe('login', () => {
    it('signs in to the core realm and returns to the current page', async () => {
      const keycloak = fakeKeycloak();

      await createCoreSessionClient(config, () => keycloak).login();

      expect(keycloak.login).toHaveBeenCalledWith({ redirectUri: window.location.href });
    });
  });

  describe('hasAdspAdmin', () => {
    const session = (roles: string[]) => ({ token: 't', roles, userId: 'u', userName: 'U' });

    it('is true for the adsp-admin realm role', () => {
      expect(hasAdspAdmin(session(['adsp-admin']))).toBe(true);
    });

    it('is false without a session', () => {
      expect(hasAdspAdmin(null)).toBe(false);
    });

    it('is false when adsp-admin is only a client role', async () => {
      const keycloak = fakeKeycloak({
        realmAccess: { roles: ['offline_access'] },
        resourceAccess: { 'urn:ads:platform:tenant-service': { roles: ['adsp-admin'] } },
      });

      const result = await createCoreSessionClient(config, () => keycloak).check();

      expect(hasAdspAdmin(result)).toBe(false);
    });
  });
});
