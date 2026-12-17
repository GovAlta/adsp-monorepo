import type { ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import * as express from 'express';
import type { Application } from 'express';
import * as passport from 'passport';
import type { Logger } from 'winston';
import { createRegistrationStore } from '../registration/store';
import type { TenantRepository } from '../tenant/repository/tenant';
import { createCatalogueRouter } from './router';
import { createCatalogueStore } from './store';

export * from './registration';
export * from './router';
export * from './store';

export const CATALOGUE_API_PATH = '/api/permission-catalogue/v1';

// A full catalogue is larger than the 100 KB default of the service's global JSON parser, so this parser must be
// applied before that one.
export function applyCatalogueBodyParser(app: Application): Application {
  app.use(CATALOGUE_API_PATH, express.json({ limit: '1mb' }));
  return app;
}

interface CatalogueMiddlewareProps {
  logger: Logger;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  tenantRepository: Pick<TenantRepository, 'find'>;
}

export function applyCatalogueMiddleware(
  app: Application,
  { logger, directory, tokenProvider, tenantRepository }: CatalogueMiddlewareProps,
): Application {
  const registrationStore = createRegistrationStore(directory, tokenProvider);
  app.use(
    CATALOGUE_API_PATH,
    passport.authenticate(['jwt', 'jwt-tenant'], { session: false }),
    createCatalogueRouter({
      logger,
      store: createCatalogueStore(directory, tokenProvider),
      readRegistrations: async () => (await registrationStore.registry()).registrations,
      readTenantNames: async () =>
        new Map(
          (await tenantRepository.find()).map(({ id, name }) => [
            `urn:ads:platform:tenant-service:v2:/tenants/${id}`,
            name,
          ]),
        ),
    }),
  );
  return app;
}
