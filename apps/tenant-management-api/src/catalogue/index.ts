import type { ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import * as express from 'express';
import type { Application } from 'express';
import * as passport from 'passport';
import type { Logger } from 'winston';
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
}

export function applyCatalogueMiddleware(
  app: Application,
  { logger, directory, tokenProvider }: CatalogueMiddlewareProps,
): Application {
  app.use(
    CATALOGUE_API_PATH,
    passport.authenticate(['jwt', 'jwt-tenant'], { session: false }),
    createCatalogueRouter({ logger, store: createCatalogueStore(directory, tokenProvider) }),
  );
  return app;
}
