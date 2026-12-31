import type { ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import { ConfigurationClient } from '@core-services/core-common';
import type { Logger } from 'winston';
import {
  createRulesProvider,
  RealmPermissionsRules,
  REALM_PERMISSIONS_MONITOR_NAME,
  REALM_PERMISSIONS_MONITOR_NAMESPACE,
} from './rules';

export * from './fileTypes';
export * from './findings';
export * from './jobs';
export * from './keycloak';
export * from './report';
export * from './rules';
export * from './traversal';

/** Reads the rules from the core configuration on every call, over the bundled defaults. */
export function createRealmPermissionsRulesProvider(
  logger: Logger,
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
): () => Promise<RealmPermissionsRules> {
  const client = new ConfigurationClient<Partial<RealmPermissionsRules>>(
    directory,
    tokenProvider,
    REALM_PERMISSIONS_MONITOR_NAMESPACE,
    REALM_PERMISSIONS_MONITOR_NAME,
  );
  return createRulesProvider({ logger, readCoreConfiguration: () => client.getCoreConfiguration() });
}
