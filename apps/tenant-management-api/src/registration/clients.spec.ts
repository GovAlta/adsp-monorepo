import { isRegistrableClient } from './clients';
import type { RealmClient } from './keycloak';

const client = (clientId: string, bearerOnly = false): RealmClient => ({ id: `id-${clientId}`, clientId, bearerOnly });

describe('isRegistrableClient', () => {
  it.each(['form-admin-app', 'urn:ads:acme:intake-app', 'team/app'])('accepts the application client %s', (id) => {
    expect(isRegistrableClient(client(id))).toBe(true);
  });

  it('rejects a bearer-only client', () => {
    expect(isRegistrableClient(client('intake-api', true))).toBe(false);
  });

  it.each(['broker', 'realm-management', 'account'])('rejects the Keycloak built-in client %s', (id) => {
    expect(isRegistrableClient(client(id))).toBe(false);
  });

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
