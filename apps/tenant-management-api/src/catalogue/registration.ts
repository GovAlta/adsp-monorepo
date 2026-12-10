import type { ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import { ConfigurationClient } from '@core-services/core-common';
import {
  PERMISSION_CATALOGUE_NAME,
  PERMISSION_CATALOGUE_NAMESPACE,
  permissionCatalogueSchema,
} from '@core-services/permission-catalogue';

export async function registerCatalogueDefinition(
  directory: ServiceDirectory,
  tokenProvider: TokenProvider,
): Promise<void> {
  const definitions = new ConfigurationClient(directory, tokenProvider, 'platform', 'configuration-service');
  await definitions.updateCoreEntries({
    [`${PERMISSION_CATALOGUE_NAMESPACE}:${PERMISSION_CATALOGUE_NAME}`]: {
      configurationSchema: permissionCatalogueSchema,
      description:
        'Permissions that registered applications can grant to their roles, and the service endpoints each permission allows.',
    },
  });
}
