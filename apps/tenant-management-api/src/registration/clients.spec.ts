import { isRegistrableClient } from './clients';
import type { RealmClient } from './keycloak';

jest.mock('../environments/environment', () => ({
  environment: { TENANT_WEB_APP_CLIENT_ID: 'tenant-management-webapp', SUBSCRIBER_APP_CLIENT_ID: 'subscriber-webapp' },
}));

const client = (clientId: string, settings: Partial<RealmClient> = {}): RealmClient => ({
  id: `id-${clientId}`,
  clientId,
  bearerOnly: false,
  protocol: 'openid-connect',
  standardFlowEnabled: true,
  implicitFlowEnabled: false,
  serviceAccountsEnabled: false,
  ...settings,
});

describe('isRegistrableClient', () => {
  it.each(['form-admin-app', 'urn:ads:acme:intake-app', 'team/app'])('accepts the application client %s', (id) => {
    expect(isRegistrableClient(client(id))).toBe(true);
  });

  it('rejects a bearer-only client', () => {
    expect(isRegistrableClient(client('intake-api', { bearerOnly: true }))).toBe(false);
  });

  it('rejects a client that does not use OpenID Connect', () => {
    expect(isRegistrableClient(client('saml-app', { protocol: 'saml' }))).toBe(false);
  });

  it('rejects a client that has a service account', () => {
    expect(isRegistrableClient(client('intake-worker', { serviceAccountsEnabled: true }))).toBe(false);
  });

  it('rejects a client that users cannot sign in to in a browser', () => {
    expect(isRegistrableClient(client('intake-script', { standardFlowEnabled: false }))).toBe(false);
  });

  it('accepts a client that signs users in with the implicit flow only', () => {
    expect(isRegistrableClient(client('legacy-app', { standardFlowEnabled: false, implicitFlowEnabled: true }))).toBe(
      true,
    );
  });

  it.each(['tenant-management-webapp', 'subscriber-webapp'])(
    'rejects the client %s whose ID the environment sets',
    (id) => {
      expect(isRegistrableClient(client(id))).toBe(false);
    },
  );

  it.each(['broker', 'realm-management', 'account', 'account-console', 'admin-cli', 'security-admin-console'])(
    'rejects the Keycloak built-in client %s',
    (id) => {
      expect(isRegistrableClient(client(id))).toBe(false);
    },
  );

  it.each([
    'urn:ads:platform:tenant-admin-app',
    'urn:ads:platform:subscriber-app',
    'urn:ads:platform:file-service',
    'urn:ads:platform:adsp-mcp',
    'api-app-client',
    'adsp-cli',
    'adsp-cli-ci',
  ])('rejects the client %s that tenant-management-api creates', (id) => {
    expect(isRegistrableClient(client(id))).toBe(false);
  });
});
