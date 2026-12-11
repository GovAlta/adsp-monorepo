import type { AdspId, ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import { ConfigurationClient } from '@core-services/core-common';
import {
  APPLICATION_REGISTRATIONS_NAME,
  APPLICATION_REGISTRATIONS_NAMESPACE,
  ApplicationRegistration,
  ApplicationRegistrations,
  emptyCatalogue,
  PERMISSION_CATALOGUE_NAME,
  PERMISSION_CATALOGUE_NAMESPACE,
  PermissionCatalogue,
} from '@core-services/permission-catalogue';

export interface RegistrationStore {
  getAll(tenantId: AdspId): Promise<ApplicationRegistrations>;
  save(tenantId: AdspId, registration: ApplicationRegistration): Promise<void>;
  delete(tenantId: AdspId, clientId: string): Promise<void>;
}

export function createRegistrationStore(directory: ServiceDirectory, tokenProvider: TokenProvider): RegistrationStore {
  const client = new ConfigurationClient<ApplicationRegistrations>(
    directory,
    tokenProvider,
    APPLICATION_REGISTRATIONS_NAMESPACE,
    APPLICATION_REGISTRATIONS_NAME,
  );

  return {
    getAll: async (tenantId) => (await client.getTenantConfiguration(tenantId)) ?? {},
    save: async (tenantId, registration) => {
      await client.updateEntries(tenantId, { [registration.clientId]: registration });
    },
    delete: async (tenantId, clientId) => {
      await client.deleteEntry(tenantId, clientId);
    },
  };
}

export function createActiveCatalogueReader(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
): () => Promise<PermissionCatalogue> {
  const client = new ConfigurationClient<PermissionCatalogue>(
    directory,
    tokenProvider,
    PERMISSION_CATALOGUE_NAMESPACE,
    PERMISSION_CATALOGUE_NAME,
  );

  return async () => (await client.getCoreDocument()).active?.configuration ?? emptyCatalogue();
}
