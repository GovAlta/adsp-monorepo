import { isRegistrableClient } from './clients';
import type { RealmClient } from './keycloak';

jest.mock('../environments/environment', () => ({
  environment: { TENANT_WEB_APP_CLIENT_ID: 'tenant-management-webapp', SUBSCRIBER_APP_CLIENT_ID: 'subscriber-webapp' },
}));

const client = (clientId: string, bearerOnly = false, protocol = 'openid-connect'): RealmClient => ({
  id: `id-${clientId}`,
  clientId,
  bearerOnly,
  protocol,
});

describe('isRegistrableClient', () => {
  it.each(['form-admin-app', 'urn:ads:acme:intake-app', 'team/app'])('accepts the application client %s', (id) => {
    expect(isRegistrableClient(client(id))).toBe(true);
  });

  it('rejects a bearer-only client', () => {
    expect(isRegistrableClient(client('intake-api', true))).toBe(false);
  });

  it('rejects a client that does not use OpenID Connect', () => {
    expect(isRegistrableClient(client('saml-app', false, 'saml'))).toBe(false);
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
