import type KeycloakAdminClient from '@keycloak/keycloak-admin-client';
import { createScopedClientFactory } from './clients';
import { ScopeDefinition } from './types';

describe('createScopedClientFactory', () => {
  const kc = {} as KeycloakAdminClient;
  const manager = { ensure: jest.fn(), remove: jest.fn() };
  const createClient = jest.fn();
  const factory = createScopedClientFactory({ manager, createClient });

  const abc: ScopeDefinition = { name: 'realm-abc', attachTo: 'tenant-realm-admin', clientRoles: [] };
  const def: ScopeDefinition = { name: 'realm-def', attachTo: 'tenant-realm-admin', clientRoles: [] };
  const invalidScope = Object.assign(new Error('Network response was not OK.'), {
    response: { status: 400 },
    responseData: { error: 'invalid_scope' },
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requests no scopes for base', async () => {
    createClient.mockResolvedValueOnce(kc);
    await expect(factory.base()).resolves.toBe(kc);
    expect(createClient).toHaveBeenCalledWith();
  });

  it('requests the scope names together', async () => {
    createClient.mockResolvedValueOnce(kc);
    await expect(factory.withScopes(abc, def)).resolves.toBe(kc);
    expect(createClient).toHaveBeenCalledWith(['realm-abc', 'realm-def']);
    expect(manager.ensure).not.toHaveBeenCalled();
  });

  it('requests no scopes without definitions', async () => {
    createClient.mockResolvedValueOnce(kc);
    await factory.withScopes();
    expect(createClient).toHaveBeenCalledWith();
  });

  it('ensures the scopes and retries once on invalid_scope', async () => {
    createClient.mockRejectedValueOnce(invalidScope).mockResolvedValueOnce(kc);

    await expect(factory.withScopes(abc, def)).resolves.toBe(kc);

    expect(manager.ensure).toHaveBeenNthCalledWith(1, abc);
    expect(manager.ensure).toHaveBeenNthCalledWith(2, def);
    expect(createClient).toHaveBeenCalledTimes(2);
  });

  it('rethrows a second failure', async () => {
    createClient.mockRejectedValueOnce(invalidScope).mockRejectedValueOnce(invalidScope);
    await expect(factory.withScopes(abc)).rejects.toBe(invalidScope);
    expect(createClient).toHaveBeenCalledTimes(2);
  });

  it('rethrows other errors without ensuring', async () => {
    const unauthorized = Object.assign(new Error('Unauthorized'), { responseData: { error: 'unauthorized_client' } });
    createClient.mockRejectedValueOnce(unauthorized);

    await expect(factory.withScopes(abc)).rejects.toBe(unauthorized);
    expect(manager.ensure).not.toHaveBeenCalled();
  });

  it('propagates an ensure failure', async () => {
    createClient.mockRejectedValueOnce(invalidScope);
    manager.ensure.mockRejectedValueOnce(new Error('forbidden'));

    await expect(factory.withScopes(abc)).rejects.toThrow('forbidden');
    expect(createClient).toHaveBeenCalledTimes(1);
  });
});
