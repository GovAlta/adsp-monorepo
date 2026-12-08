import { adspId, AdspId, ServiceDirectory } from '@abgov/adsp-service-sdk';
import { RedisClient } from 'redis';
import { Logger } from 'winston';

import { combineClients, TokenHandlerConfiguration } from '../token/configuration';
import { AuthenticationClient } from '../token/model';
import { ClientCredentialRepository } from '../token/repository';
import { Client, ClientCredentials } from '../token/types';
import { createKey, decryptAndDeserialize, serializeAndEncrypt } from '../util';

export const CORE_REALM = 'core';
// Stands in for a tenant ID on the core realm's clients and token set; it is not a tenant ID, so it can't match one.
export const CORE_REALM_ID: AdspId = adspId`urn:ads:platform:token-handler:v1:/realms/core`;

interface CoreRealmRepositoryProps {
  redisClient: RedisClient;
  storeSecret: string;
}

/**
 * Stores the credentials of core configuration clients registered in the core realm. These are registered once per
 * environment rather than per tenant, so they are kept under their own keys.
 */
export function createCoreRealmRepository({
  redisClient,
  storeSecret,
}: CoreRealmRepositoryProps): ClientCredentialRepository {
  const key = createKey(storeSecret);
  const getKey = (client: Client) => `reg:core-realm:${client.id}`;

  return {
    get: (client) =>
      new Promise((resolve, reject) =>
        redisClient.get(getKey(client), (err, value) => {
          // Errors here would otherwise escape the promise, since this runs in Redis's callback.
          try {
            if (err) {
              throw err;
            }
            resolve(value ? (decryptAndDeserialize(key, value) as ClientCredentials) : null);
          } catch (getErr) {
            reject(getErr);
          }
        }),
      ),
    save: (client, credentials) =>
      new Promise((resolve, reject) =>
        redisClient.set(getKey(client), serializeAndEncrypt(key, credentials), (err) =>
          err ? reject(err) : resolve(credentials),
        ),
      ),
  };
}

type ClientConfigurations = Parameters<typeof combineClients>[1];

/**
 * The configuration of requests without a tenant. It has no clients for the other token handler endpoints, as before,
 * and gives the multi-tenant endpoints the clients of the core configuration for signing in to the core realm.
 */
export class CoreRealmConfiguration extends TokenHandlerConfiguration {
  private coreRealm: TokenHandlerConfiguration;

  constructor(
    accessServiceUrl: URL,
    logger: Logger,
    directory: ServiceDirectory,
    repository: ClientCredentialRepository,
    coreRealmRepository: ClientCredentialRepository,
    clients?: ClientConfigurations,
  ) {
    super(accessServiceUrl, logger, directory, repository, undefined, {});
    this.coreRealm = new TokenHandlerConfiguration(
      accessServiceUrl,
      logger,
      directory,
      coreRealmRepository,
      CORE_REALM_ID,
      {
        clients: combineClients(undefined, clients),
      },
    );
  }

  public getCoreRealmClient(clientId: string): AuthenticationClient {
    return this.coreRealm.getClient(clientId);
  }
}
