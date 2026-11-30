import { getClientCredentialsUrl, getRealmConsoleUrl } from './links';

describe('getRealmConsoleUrl', () => {
  it('links to the realm home in the Keycloak admin console', () => {
    expect(getRealmConsoleUrl('https://access.test/auth', 'tenant-a')).toBe(
      'https://access.test/auth/admin/tenant-a/console/',
    );
  });
});

describe('getClientCredentialsUrl', () => {
  it('links to the Credentials tab of the client in the Keycloak admin console', () => {
    expect(getClientCredentialsUrl('https://access.test', 'tenant-a', 'client-id')).toBe(
      'https://access.test/admin/tenant-a/console/#/tenant-a/clients/client-id/credentials',
    );
  });
});
