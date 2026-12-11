import type { ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import { ConfigurationClient } from '@core-services/core-common';
import {
  APPLICATION_REGISTRATIONS_NAME,
  APPLICATION_REGISTRATIONS_NAMESPACE,
  applicationRegistrationsSchema,
  APPLICATION_REGISTRY_NAME,
  APPLICATION_REGISTRY_NAMESPACE,
  applicationRegistrySchema,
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
    // All definitions go in one update: two startup PATCHes of the definitions document can lose one of them.
    [`${APPLICATION_REGISTRATIONS_NAMESPACE}:${APPLICATION_REGISTRATIONS_NAME}`]: {
      configurationSchema: applicationRegistrationsSchema,
      description:
        'Applications of the tenant that the ADSP Proxy authorizes by application role, and the permissions each role grants.',
    },
    [`${APPLICATION_REGISTRY_NAMESPACE}:${APPLICATION_REGISTRY_NAME}`]: {
      configurationSchema: applicationRegistrySchema,
      description:
        'Applications that the ADSP Proxy authorizes by application role, with the tenant that registered each one and the tenants where it applies.',
    },
  });
}
