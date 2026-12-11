import type { ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import { ConfigurationClient } from '@core-services/core-common';
import {
  emptyCatalogue,
  PERMISSION_CATALOGUE_NAME,
  PERMISSION_CATALOGUE_NAMESPACE,
  PermissionCatalogue,
} from '@core-services/permission-catalogue';
import type { CatalogueStore } from './router';

export function createCatalogueStore(directory: ServiceDirectory, tokenProvider: TokenProvider): CatalogueStore {
  const client = new ConfigurationClient<PermissionCatalogue>(
    directory,
    tokenProvider,
    PERMISSION_CATALOGUE_NAMESPACE,
    PERMISSION_CATALOGUE_NAME,
  );

  return {
    get: async () => {
      const { latest, active } = await client.getCoreDocument();
      return {
        revision: latest?.revision ?? null,
        lastUpdated: latest?.lastUpdated ?? null,
        activeRevision: active?.revision ?? null,
        catalogue: latest?.configuration ?? emptyCatalogue(),
      };
    },
    create: async (catalogue, expectedRevision, expectedLastUpdated) => {
      const { revision, lastUpdated } = await client.createCoreRevision({
        configuration: catalogue,
        expectedRevision,
        expectedLastUpdated,
        setActive: true,
      });
      return { revision, lastUpdated };
    },
    activate: (revision) => client.setCoreActiveRevision(revision),
  };
}
