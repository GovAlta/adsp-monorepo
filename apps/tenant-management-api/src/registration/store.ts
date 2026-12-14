import type { ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import { ConfigurationClient, ConflictError } from '@core-services/core-common';
import {
  APPLICATION_REGISTRY_NAME,
  APPLICATION_REGISTRY_NAMESPACE,
  ApplicationRegistration,
  ApplicationRegistry,
  emptyCatalogue,
  PERMISSION_CATALOGUE_NAME,
  PERMISSION_CATALOGUE_NAMESPACE,
  PermissionCatalogue,
} from '@core-services/permission-catalogue';

const MAX_WRITE_ATTEMPTS = 3;

export interface RegistrationStore {
  list(registeringTenantId: string): Promise<ApplicationRegistration[]>;
  /** Every registration of every tenant, with the revision they come from. */
  registry(): Promise<{ revision: number | null; registrations: ApplicationRegistration[] }>;
  /**
   * Changes one registration of the core registry. apply gets the current registration and returns the new one, or
   * null to delete it. When another save wrote the registry first, the store reads it again and calls apply again.
   */
  change(
    registeringTenantId: string,
    clientId: string,
    apply: (
      current: ApplicationRegistration | undefined,
      registrations: ApplicationRegistration[],
    ) => ApplicationRegistration | null,
  ): Promise<ApplicationRegistration | null>;
}

export function createRegistrationStore(directory: ServiceDirectory, tokenProvider: TokenProvider): RegistrationStore {
  const client = new ConfigurationClient<ApplicationRegistry>(
    directory,
    tokenProvider,
    APPLICATION_REGISTRY_NAMESPACE,
    APPLICATION_REGISTRY_NAME,
  );
  const isOf = (registeringTenantId: string, clientId?: string) => (registration: ApplicationRegistration) =>
    registration.registeringTenantId === registeringTenantId &&
    (clientId === undefined || registration.clientId === clientId);

  const read = async () => {
    const { latest } = await client.getCoreDocument();
    return { revision: latest?.revision ?? null, registrations: latest?.configuration?.registrations ?? [] };
  };

  return {
    list: async (registeringTenantId) => (await read()).registrations.filter(isOf(registeringTenantId)),
    registry: read,
    change: async (registeringTenantId, clientId, apply) => {
      for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt++) {
        const { revision, registrations } = await read();
        const matches = isOf(registeringTenantId, clientId);
        const changed = apply(registrations.find(matches), registrations);
        const others = registrations.filter((registration) => !matches(registration));
        try {
          await client.createCoreRevision({
            configuration: { registrations: changed ? [...others, changed] : others },
            expectedRevision: revision,
            expectedLastUpdated: null,
            setActive: true,
          });
          return changed;
        } catch (err) {
          if (!(err instanceof ConflictError)) {
            throw err;
          }
        }
      }
      throw new ConflictError('The application registry changed during the save. Try again.');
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
