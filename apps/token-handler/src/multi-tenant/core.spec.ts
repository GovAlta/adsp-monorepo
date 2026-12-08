import { adspId, ServiceDirectory } from '@abgov/adsp-service-sdk';
import { RedisClient } from 'redis';
import { Logger } from 'winston';

import { ClientCredentialRepository } from '../token/repository';
import { CORE_REALM_ID, CoreRealmConfiguration, createCoreRealmRepository } from './core';

describe('multi-tenant core realm', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn() } as unknown as Logger;
  const credentials = {
    realm: 'core',
    clientId: 'client-123',
    clientSecret: 'secret',
    registrationUrl: 'https://access.example.ca/registration',
    registrationToken: 'registration-token',
  };

  const createRedisMock = () => {
    const values = new Map<string, string>();
    return {
      values,
      get: jest.fn((key: string, callback) => callback(null, values.get(key) ?? null)),
      set: jest.fn((key: string, value: string, callback) => {
        values.set(key, value);
        callback(null);
      }),
    };
  };

  describe('createCoreRealmRepository', () => {
    const client = { id: 'workspace', name: 'Workspace', tenantId: CORE_REALM_ID, core: true, targets: {} };

    it('can save credentials encrypted under the core realm key of the client and read them back', async () => {
      const redisMock = createRedisMock();
      const repository = createCoreRealmRepository({
        redisClient: redisMock as unknown as RedisClient,
        storeSecret: 'store-secret',
      });

      await repository.save(client, credentials);

      const stored = redisMock.values.get('reg:core-realm:workspace');
      expect(stored).toBeTruthy();
      expect(stored).not.toContain('secret');
      expect(await repository.get(client)).toEqual(credentials);
    });

    it('can return null for a client that is not registered', async () => {
      const repository = createCoreRealmRepository({
        redisClient: createRedisMock() as unknown as RedisClient,
        storeSecret: 'store-secret',
      });

      expect(await repository.get(client)).toBeNull();
    });

    it("can reject, rather than throw from Redis's callback, when stored credentials can't be decrypted", async () => {
      const redisClient = {
        get: (_key: string, callback: (err: Error, value: string) => void) =>
          setImmediate(() => callback(null, 'not-encrypted:value')),
      };
      const repository = createCoreRealmRepository({
        redisClient: redisClient as unknown as RedisClient,
        storeSecret: 'store-secret',
      });

      await expect(repository.get(client)).rejects.toThrow();
    });
  });

  describe('CoreRealmConfiguration', () => {
    const directoryMock = { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() } as unknown as ServiceDirectory;
    const tenantRepository = { get: jest.fn(), save: jest.fn() } as ClientCredentialRepository;
    const coreRealmRepository = {
      get: jest.fn(async () => credentials),
      save: jest.fn(),
    } as ClientCredentialRepository;
    const clients = {
      workspace: {
        name: 'Workspace',
        successRedirectUrl: '/signed-in',
        targets: { 'form-service': { id: 'form-service', upstream: 'urn:ads:platform:form-service' } },
      },
    };

    const createConfiguration = () =>
      new CoreRealmConfiguration(
        new URL('https://access.example.ca'),
        loggerMock,
        directoryMock,
        tenantRepository,
        coreRealmRepository,
        clients as never,
      );

    it('has no clients for the other token handler endpoints', () => {
      expect(createConfiguration().getClients()).toEqual([]);
      expect(createConfiguration().getClient('workspace')).toBeUndefined();
    });

    it('can get a client of the core configuration for the core realm, with its core realm credentials', async () => {
      const client = createConfiguration().getCoreRealmClient('workspace');

      expect(client).toMatchObject({ id: 'workspace', core: true, successRedirectUrl: '/signed-in' });
      expect(client.tenantId.toString()).toBe(CORE_REALM_ID.toString());
      expect(await client.getCredentials()).toEqual(credentials);
      expect(tenantRepository.get).not.toHaveBeenCalled();
    });

    it('can return undefined for a client that is not in the core configuration', () => {
      expect(createConfiguration().getCoreRealmClient('other')).toBeUndefined();
    });
  });

  it('uses an ID for the core realm that is not a tenant ID', () => {
    expect(CORE_REALM_ID.toString()).not.toEqual(adspId`urn:ads:platform:tenant-service:v2:/tenants/core`.toString());
    expect(CORE_REALM_ID.service).not.toBe('tenant-service');
  });
});
