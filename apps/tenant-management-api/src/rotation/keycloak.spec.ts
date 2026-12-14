import type KcAdminClient from '@keycloak/keycloak-admin-client';
import axios from 'axios';
import type { Logger } from 'winston';
import { createCoreClientSecretRotationFactory } from './keycloak';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('createCoreClientSecretRotationFactory', () => {
  const realm = 'realm-a';
  const scopeName = `broker-rotation-${realm}`;
  const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const clients = {
    scopeAdminClientId: 'scope-admin',
    scopeAdminClientSecret: 'scope-admin-secret',
    rotationClientId: 'client-secret-rotation',
    rotationClientSecret: 'rotation-secret',
  };

  const api = {
    clients: {
      find: jest.fn(),
      findRole: jest.fn(),
      listOptionalClientScopes: jest.fn(),
      addOptionalClientScope: jest.fn(),
    },
    clientScopes: {
      findOneByName: jest.fn(),
      create: jest.fn(),
      addClientScopeMappings: jest.fn(),
      delByName: jest.fn(),
    },
  };

  let instances: { options: unknown; auth: jest.Mock; accessToken?: string }[];
  let failSignInFor: string | undefined;
  class FakeClient {
    clients = api.clients;
    clientScopes = api.clientScopes;
    accessToken?: string;
    auth = jest.fn(async ({ clientId }: { clientId: string }) => {
      if (clientId === failSignInFor) {
        throw new Error('invalid_client');
      }
      this.accessToken = `${clientId}-token`;
    });
    constructor(public options: unknown) {
      instances.push(this);
    }
  }

  const masterClients: Record<string, { id: string }> = {
    'client-secret-rotation': { id: 'rotation-uuid' },
    'core-realm': { id: 'core-realm-uuid' },
    [`${realm}-realm`]: { id: 'realm-a-realm-uuid' },
  };

  const createFactory = () =>
    createCoreClientSecretRotationFactory(
      'https://access',
      clients,
      logger,
      async () => FakeClient as unknown as typeof KcAdminClient,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    instances = [];
    failSignInFor = undefined;
    api.clients.find.mockImplementation(async ({ clientId }) => {
      const entry = masterClients[clientId];
      return entry ? [entry] : [];
    });
    api.clients.findRole.mockImplementation(async ({ id, roleName }) => ({ id: `${id}-${roleName}`, name: roleName }));
    api.clients.listOptionalClientScopes.mockResolvedValue([]);
    api.clientScopes.delByName.mockResolvedValue(undefined);
  });

  describe('when the scope exists', () => {
    beforeEach(() => {
      api.clientScopes.findOneByName.mockResolvedValue({ id: 'scope-uuid', name: scopeName });
    });

    it('signs in as the scope admin, then as the rotation client with only the realm scope', async () => {
      api.clients.listOptionalClientScopes.mockResolvedValue([{ id: 'scope-uuid' }]);

      await (
        await createFactory()
      )(realm);

      expect(instances).toHaveLength(2);
      expect(instances[0].auth).toHaveBeenCalledWith({
        grantType: 'client_credentials',
        clientId: 'scope-admin',
        clientSecret: 'scope-admin-secret',
      });
      expect(instances[1].auth).toHaveBeenCalledWith({
        grantType: 'client_credentials',
        clientId: 'client-secret-rotation',
        clientSecret: 'rotation-secret',
        scopes: [scopeName],
      });
      expect(api.clientScopes.create).not.toHaveBeenCalled();
      expect(api.clients.addOptionalClientScope).not.toHaveBeenCalled();
    });

    it('attaches the scope to the rotation client when it is not attached', async () => {
      await (
        await createFactory()
      )(realm);

      expect(api.clients.addOptionalClientScope).toHaveBeenCalledWith({
        realm: 'master',
        id: 'rotation-uuid',
        clientScopeId: 'scope-uuid',
      });
      expect(api.clientScopes.create).not.toHaveBeenCalled();
    });
  });

  describe('when the scope is missing', () => {
    beforeEach(() => {
      api.clientScopes.findOneByName
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ id: 'scope-uuid', name: scopeName });
    });

    it('creates it with only the core client roles and the realm identity provider roles, and attaches it', async () => {
      await (
        await createFactory()
      )(realm);

      expect(api.clientScopes.create).toHaveBeenCalledWith(
        expect.objectContaining({ realm: 'master', name: scopeName, protocol: 'openid-connect' }),
      );
      expect(api.clientScopes.addClientScopeMappings).toHaveBeenCalledWith(
        { realm: 'master', id: 'scope-uuid', client: 'core-realm-uuid' },
        ['view-clients', 'query-clients', 'manage-clients'].map((name) => ({ id: `core-realm-uuid-${name}`, name })),
      );
      expect(api.clientScopes.addClientScopeMappings).toHaveBeenCalledWith(
        { realm: 'master', id: 'scope-uuid', client: 'realm-a-realm-uuid' },
        ['view-identity-providers', 'manage-identity-providers'].map((name) => ({
          id: `realm-a-realm-uuid-${name}`,
          name,
        })),
      );
      expect(api.clientScopes.addClientScopeMappings).toHaveBeenCalledTimes(2);
      expect(api.clients.addOptionalClientScope).toHaveBeenCalledWith({
        realm: 'master',
        id: 'rotation-uuid',
        clientScopeId: 'scope-uuid',
      });
      expect(instances[1].auth).toHaveBeenCalledWith(expect.objectContaining({ scopes: [scopeName] }));
    });

    it('removes the incomplete scope and does not sign in the rotation client when a role is missing', async () => {
      api.clients.findRole.mockImplementation(async ({ id, roleName }) =>
        roleName === 'manage-identity-providers' ? null : { id: `${id}-${roleName}`, name: roleName },
      );

      await expect((await createFactory())(realm)).rejects.toThrow(`Roles of '${realm}-realm' not found`);

      expect(api.clientScopes.delByName).toHaveBeenCalledWith({ realm: 'master', name: scopeName });
      expect(api.clients.addOptionalClientScope).not.toHaveBeenCalled();
      expect(instances).toHaveLength(1);
    });

    it('removes the incomplete scope when attaching it fails', async () => {
      api.clients.addOptionalClientScope.mockRejectedValue(new Error('forbidden'));

      await expect((await createFactory())(realm)).rejects.toThrow('forbidden');

      expect(api.clientScopes.delByName).toHaveBeenCalledWith({ realm: 'master', name: scopeName });
    });

    it('still reports the original error when removing the incomplete scope fails', async () => {
      api.clients.findRole.mockResolvedValue(null);
      api.clientScopes.delByName.mockRejectedValue(new Error('delete failed'));

      await expect((await createFactory())(realm)).rejects.toThrow("Roles of 'core-realm' not found");

      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('delete failed'), expect.anything());
    });
  });

  it('fails without creating anything when the rotation client does not exist', async () => {
    delete masterClients['client-secret-rotation'];
    try {
      await expect((await createFactory())(realm)).rejects.toThrow(
        "Rotation client 'client-secret-rotation' not found in master realm.",
      );
      expect(api.clientScopes.create).not.toHaveBeenCalled();
    } finally {
      masterClients['client-secret-rotation'] = { id: 'rotation-uuid' };
    }
  });

  it('fails before any scope work when the scope admin cannot sign in', async () => {
    failSignInFor = 'scope-admin';

    await expect((await createFactory())(realm)).rejects.toThrow('invalid_client');

    expect(api.clientScopes.findOneByName).not.toHaveBeenCalled();
    expect(instances).toHaveLength(1);
  });

  it('fails after the scope is ready when the rotation client cannot sign in', async () => {
    failSignInFor = 'client-secret-rotation';
    api.clientScopes.findOneByName.mockResolvedValue({ id: 'scope-uuid', name: scopeName });
    api.clients.listOptionalClientScopes.mockResolvedValue([{ id: 'scope-uuid' }]);

    await expect((await createFactory())(realm)).rejects.toThrow('invalid_client');

    expect(instances).toHaveLength(2);
  });

  describe('admin calls', () => {
    beforeEach(() => {
      api.clientScopes.findOneByName.mockResolvedValue({ id: 'scope-uuid', name: scopeName });
      api.clients.listOptionalClientScopes.mockResolvedValue([{ id: 'scope-uuid' }]);
    });

    const authHeaders = { headers: { Authorization: 'Bearer client-secret-rotation-token' } };

    it("use the rotation client's token, not the scope admin's", async () => {
      axiosMock.get.mockResolvedValue({ data: [] });
      const keycloak = await (await createFactory())(realm);

      await keycloak.findBrokerClient(`broker-${realm}`);

      expect(axiosMock.get).toHaveBeenCalledWith('https://access/auth/admin/realms/core/clients', {
        ...authHeaders,
        params: { clientId: `broker-${realm}` },
      });
    });

    it('finds only the exact broker client', async () => {
      axiosMock.get.mockResolvedValue({
        data: [
          { id: '1', clientId: `broker-${realm}-other` },
          { id: '2', clientId: `broker-${realm}` },
        ],
      });
      const keycloak = await (await createFactory())(realm);

      expect(await keycloak.findBrokerClient(`broker-${realm}`)).toEqual({ id: '2', clientId: `broker-${realm}` });
    });

    it('rotates, reads, and invalidates the secret in core and reads and updates the identity provider in the realm', async () => {
      axiosMock.get
        .mockResolvedValueOnce({ data: { value: 'new' } })
        .mockResolvedValueOnce({ data: { alias: 'core' } });
      const keycloak = await (await createFactory())(realm);

      await keycloak.rotateBrokerSecret('uuid');
      expect(await keycloak.getBrokerSecret('uuid')).toBe('new');
      await keycloak.invalidateRotatedBrokerSecret('uuid');
      expect(await keycloak.getCoreIdentityProvider()).toEqual({ alias: 'core' });
      await keycloak.updateCoreIdentityProvider({ alias: 'core' });

      const core = 'https://access/auth/admin/realms/core/clients/uuid';
      const idp = `https://access/auth/admin/realms/${realm}/identity-provider/instances/core`;
      expect(axiosMock.post).toHaveBeenCalledWith(`${core}/client-secret`, null, authHeaders);
      expect(axiosMock.get).toHaveBeenCalledWith(`${core}/client-secret`, authHeaders);
      expect(axiosMock.delete).toHaveBeenCalledWith(`${core}/client-secret/rotated`, authHeaders);
      expect(axiosMock.get).toHaveBeenCalledWith(idp, authHeaders);
      expect(axiosMock.put).toHaveBeenCalledWith(idp, { alias: 'core' }, authHeaders);
    });
  });
});
