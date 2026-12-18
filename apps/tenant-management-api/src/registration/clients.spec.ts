import { isRegistrableClient, toApplicationClientRepresentation } from './clients';
import { RealmClient, toRealmClient } from './keycloak';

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

const inTenant = { inCore: false };
const inCore = { inCore: true };

describe('isRegistrableClient', () => {
  it.each(['form-admin-app', 'urn:ads:acme:intake-app', 'team/app'])('accepts the application client %s', (id) => {
    expect(isRegistrableClient(client(id), inTenant)).toBe(true);
  });

  it('rejects a bearer-only client', () => {
    expect(isRegistrableClient(client('intake-api', { bearerOnly: true }), inTenant)).toBe(false);
  });

  it('rejects a client that does not use OpenID Connect', () => {
    expect(isRegistrableClient(client('saml-app', { protocol: 'saml' }), inTenant)).toBe(false);
  });

  it('rejects a client that has a service account', () => {
    expect(isRegistrableClient(client('intake-worker', { serviceAccountsEnabled: true }), inTenant)).toBe(false);
  });

  it('rejects a client that users cannot sign in to in a browser', () => {
    expect(isRegistrableClient(client('intake-script', { standardFlowEnabled: false }), inTenant)).toBe(false);
  });

  it('accepts a client that signs users in with the implicit flow only', () => {
    expect(
      isRegistrableClient(client('legacy-app', { standardFlowEnabled: false, implicitFlowEnabled: true }), inTenant),
    ).toBe(true);
  });

  it.each(['tenant-management-webapp', 'subscriber-webapp'])(
    'rejects the client %s whose ID the environment sets',
    (id) => {
      expect(isRegistrableClient(client(id), inTenant)).toBe(false);
    },
  );

  it.each(['broker', 'realm-management', 'account', 'account-console', 'admin-cli', 'security-admin-console'])(
    'rejects the Keycloak built-in client %s',
    (id) => {
      expect(isRegistrableClient(client(id), inTenant)).toBe(false);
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
    expect(isRegistrableClient(client(id), inTenant)).toBe(false);
  });

  it.each([
    'urn:ads:platform:tenant-admin-app',
    'urn:ads:platform:form-app',
    'tenant-management-webapp',
    'adsp-cli',
    'adsp-cli-ci',
    'api-app-client',
  ])('accepts the platform client %s in the core realm, so core admins can register platform apps', (id) => {
    expect(isRegistrableClient(client(id), inCore)).toBe(true);
  });

  it.each(['form-admin-app', 'urn:ads:acme:intake-app', 'team/app'])(
    'rejects the client %s in the core realm, so a core registration cannot apply to a tenant client',
    (id) => {
      expect(isRegistrableClient(client(id), inCore)).toBe(false);
    },
  );

  it('rejects a Keycloak built-in client in the core realm', () => {
    expect(isRegistrableClient(client('admin-cli'), inCore)).toBe(false);
  });

  it('rejects a platform client that has a service account in the core realm', () => {
    expect(isRegistrableClient(client('urn:ads:platform:file-service', { serviceAccountsEnabled: true }), inCore)).toBe(
      false,
    );
  });
});

describe('toApplicationClientRepresentation', () => {
  const request = { clientId: 'intake-portal', name: 'Intake Portal', redirectUris: ['https://intake.alberta.ca/*'] };

  it('is a public client with the standard flow only, PKCE and the redirect URIs', () => {
    expect(toApplicationClientRepresentation(request)).toMatchObject({
      clientId: 'intake-portal',
      name: 'Intake Portal',
      publicClient: true,
      standardFlowEnabled: true,
      implicitFlowEnabled: false,
      directAccessGrantsEnabled: false,
      serviceAccountsEnabled: false,
      redirectUris: ['https://intake.alberta.ca/*'],
      webOrigins: ['+'],
      attributes: { 'pkce.code.challenge.method': 'S256', 'post.logout.redirect.uris': '+' },
    });
  });

  it('passes the registration filter of a tenant realm', () => {
    expect(isRegistrableClient(toRealmClient(toApplicationClientRepresentation(request)), inTenant)).toBe(true);
  });

  it.each(['urn:ads:platform:form-app', 'adsp-cli', 'tenant-management-webapp', 'account'])(
    'does not pass the filter of a tenant realm with the reserved or built-in ID %s',
    (clientId) => {
      const representation = toApplicationClientRepresentation({ ...request, clientId });
      expect(isRegistrableClient(toRealmClient(representation), inTenant)).toBe(false);
    },
  );
});
