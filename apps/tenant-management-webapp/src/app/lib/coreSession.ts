import { ADSP_ADMIN_ROLE } from '@core-services/permission-catalogue';
import Keycloak, { KeycloakConfig } from 'keycloak-js';

const CORE_REALM = 'core';
const MIN_TOKEN_VALIDITY_SECONDS = 30;

export interface CoreSession {
  token: string;
  roles: string[];
  userId: string;
  userName: string;
}

export class CoreSessionExpiredError extends Error {
  constructor() {
    super('The core realm session expired.');
    Object.setPrototypeOf(this, CoreSessionExpiredError.prototype);
  }
}

export interface CoreSessionClient {
  check(): Promise<CoreSession | null>;
  getToken(): Promise<string>;
  login(): Promise<void>;
}

// This instance is separate from the tenant-realm instance in keycloak.ts. That one is a singleton that replaces
// itself when the realm changes, so using it for the core realm would end the tenant session.
export function createCoreSessionClient(
  config: { url: string; clientId: string },
  createKeycloak: (config: KeycloakConfig) => Keycloak = (c) => new Keycloak(c),
): CoreSessionClient {
  const keycloak = createKeycloak({ url: config.url, clientId: config.clientId, realm: CORE_REALM });
  let initialized: Promise<boolean> | null = null;
  const initialize = () => {
    if (!initialized) {
      initialized = keycloak.init({
        onLoad: 'check-sso',
        silentCheckSsoRedirectUri: `${window.location.origin}/silent-check-sso.html`,
        silentCheckSsoFallback: false,
        // The tenant-realm instance reads the callback from the URL fragment on every page load, and keycloak-js
        // keeps callback state in shared localStorage. A query callback keeps it from taking the core realm's code.
        responseMode: 'query',
      });
    }
    return initialized;
  };

  return {
    check: async () => {
      await initialize();
      if (!keycloak.authenticated) {
        return null;
      }
      return {
        token: keycloak.token,
        roles: keycloak.realmAccess?.roles ?? [],
        userId: keycloak.tokenParsed?.sub,
        userName: (keycloak.tokenParsed?.['name'] as string) ?? keycloak.tokenParsed?.['preferred_username'],
      };
    },
    getToken: async () => {
      await initialize();
      if (!keycloak.authenticated) {
        throw new CoreSessionExpiredError();
      }
      try {
        await keycloak.updateToken(MIN_TOKEN_VALIDITY_SECONDS);
      } catch {
        throw new CoreSessionExpiredError();
      }
      return keycloak.token;
    },
    login: async () => {
      await initialize();
      await keycloak.login({ redirectUri: window.location.href });
    },
  };
}

export function hasAdspAdmin(session: CoreSession | null): boolean {
  return !!session?.roles.includes(ADSP_ADMIN_ROLE);
}
