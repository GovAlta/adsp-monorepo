import type { ApplicationRegistration, PermissionCatalogue } from '@core-services/permission-catalogue';
import type { Logger } from 'winston';
import { createLookups, Lookups } from './lookups';
import type { CatalogueSource, RegistrySource, TenantSource } from './sources';
import { parseCatalogue, parseRegistry } from './validation';

export interface AuthorizationSnapshot extends Lookups {
  registryRevision: number | null;
  catalogueRevision: number | null;
  registrations: ApplicationRegistration[];
  // Realm name, as the token's issuer has it, to tenant ID (URN).
  tenantIdsByRealm: ReadonlyMap<string, string>;
  catalogue: PermissionCatalogue;
}

export interface ConfigurationLoaderOptions {
  registrySource: RegistrySource;
  catalogueSource: CatalogueSource;
  tenantSource: TenantSource;
  logger: Pick<Logger, 'info' | 'warn'>;
  pollMs: number;
  maxAgeMs: number;
  now?: () => number;
}

export interface ConfigurationLoader {
  refresh(): Promise<void>;
  start(): void;
  stop(): void;
  isLoaded(): boolean;
  current(): AuthorizationSnapshot | undefined;
}

interface RegistryPart {
  etag: string | undefined;
  revision: number | null;
  registrations: ApplicationRegistration[];
  tenantIdsByRealm: Map<string, string>;
  confirmedAt: number;
}

interface CataloguePart {
  revision: number | null;
  lastUpdated: string | null;
  catalogue: PermissionCatalogue;
  confirmedAt: number;
}

type PartName = 'registry' | 'catalogue';

export function createConfigurationLoader({
  registrySource,
  catalogueSource,
  tenantSource,
  logger,
  pollMs,
  maxAgeMs,
  now = Date.now,
}: ConfigurationLoaderOptions): ConfigurationLoader {
  let registry: RegistryPart | undefined;
  let catalogue: CataloguePart | undefined;
  let snapshot: AuthorizationSnapshot | undefined;
  let stale = false;
  let running: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  const lastFailure: Record<PartName, string | undefined> = { registry: undefined, catalogue: undefined };

  // A failure repeats on every poll while it lasts, so log it only when it differs from the last one.
  function fail(part: PartName, message: string) {
    if (lastFailure[part] !== message) {
      lastFailure[part] = message;
      logger.warn(message);
    }
  }

  async function refreshRegistry(): Promise<boolean> {
    try {
      const read = await registrySource.read(registry?.etag);
      if (!read.changed) {
        if (registry) {
          registry.confirmedAt = now();
          lastFailure.registry = undefined;
        }
        return false;
      }

      const parsed = parseRegistry(read.body);
      if ('errors' in parsed) {
        fail(
          'registry',
          `The application registry is not valid; the proxy keeps the last good one. ${parsed.errors.join('; ')}`,
        );
        return false;
      }

      // Read after the registry, so every tenant that a registration names is in the list.
      const tenants = await tenantSource.read();
      registry = {
        etag: read.etag,
        revision: parsed.value.revision,
        registrations: parsed.value.registrations,
        tenantIdsByRealm: new Map(tenants.map(({ id, realm }) => [realm, id])),
        confirmedAt: now(),
      };
      lastFailure.registry = undefined;
      logger.info(
        `Loaded application registry revision ${registry.revision} with ${registry.registrations.length} registrations and ${tenants.length} tenants.`,
      );
      return true;
    } catch (err) {
      fail('registry', `The proxy cannot load the application registry. ${err?.message ?? err}`);
      return false;
    }
  }

  async function refreshCatalogue(): Promise<boolean> {
    try {
      const read = await catalogueSource.read();
      if (catalogue && read.revision === catalogue.revision && read.lastUpdated === catalogue.lastUpdated) {
        catalogue.confirmedAt = now();
        lastFailure.catalogue = undefined;
        return false;
      }

      const parsed = parseCatalogue(read.catalogue);
      if ('errors' in parsed) {
        fail(
          'catalogue',
          `The permission catalogue revision ${read.revision} is not valid; the proxy keeps the last good one. ${parsed.errors.join('; ')}`,
        );
        return false;
      }

      catalogue = {
        revision: read.revision,
        lastUpdated: read.lastUpdated,
        catalogue: parsed.value,
        confirmedAt: now(),
      };
      lastFailure.catalogue = undefined;
      if (read.revision === null) {
        logger.warn('The permission catalogue has no active revision; the proxy uses an empty catalogue.');
      } else {
        logger.info(`Loaded permission catalogue revision ${read.revision}.`);
      }
      return true;
    } catch (err) {
      fail('catalogue', `The proxy cannot load the permission catalogue. ${err?.message ?? err}`);
      return false;
    }
  }

  function staleAt(time: number): boolean {
    return time - registry.confirmedAt > maxAgeMs || time - catalogue.confirmedAt > maxAgeMs;
  }

  async function refresh(): Promise<void> {
    const [registryChanged, catalogueChanged] = await Promise.all([refreshRegistry(), refreshCatalogue()]);
    if ((registryChanged || catalogueChanged) && registry && catalogue) {
      snapshot = Object.freeze({
        registryRevision: registry.revision,
        catalogueRevision: catalogue.revision,
        registrations: registry.registrations,
        tenantIdsByRealm: registry.tenantIdsByRealm,
        catalogue: catalogue.catalogue,
        ...createLookups(registry.registrations, catalogue.catalogue),
      });
    }

    const isStale = !!snapshot && staleAt(now());
    if (isStale && !stale) {
      logger.warn(`The authorization configuration is stale: a part was not confirmed in the last ${maxAgeMs} ms.`);
    } else if (!isStale && stale) {
      logger.info('The authorization configuration is no longer stale.');
    }
    stale = isStale;
  }

  function tick() {
    if (!running) {
      running = refresh().finally(() => (running = undefined));
    }
  }

  return {
    refresh,
    start: () => {
      if (!timer) {
        tick();
        timer = setInterval(tick, pollMs);
        timer.unref();
      }
    },
    stop: () => {
      clearInterval(timer);
      timer = undefined;
    },
    isLoaded: () => !!snapshot,
    current: () => (snapshot && !staleAt(now()) ? snapshot : undefined),
  };
}
