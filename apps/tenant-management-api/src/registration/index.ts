import type { AuditService, ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import type { Application, RequestHandler } from 'express';
import * as passport from 'passport';
import type { Logger } from 'winston';
import type { CreateRegistrationKeycloak } from './keycloak';
import { createRegistrationRouter, REGISTRATION_API_PATH } from './router';
import { createActiveCatalogueReader, createRegistrationStore } from './store';

export * from './audit';
export * from './clients';
export * from './keycloak';
export * from './router';
export * from './store';

interface RegistrationMiddlewareProps {
  logger: Logger;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  auditService: Pick<AuditService, 'record'>;
  tenantHandler: RequestHandler;
  createKeycloak: CreateRegistrationKeycloak;
}

export function applyRegistrationMiddleware(
  app: Application,
  { logger, directory, tokenProvider, auditService, tenantHandler, createKeycloak }: RegistrationMiddlewareProps,
): Application {
  app.use(
    REGISTRATION_API_PATH,
    passport.authenticate(['jwt', 'jwt-tenant'], { session: false }),
    tenantHandler,
    createRegistrationRouter({
      logger,
      store: createRegistrationStore(directory, tokenProvider),
      getActiveCatalogue: createActiveCatalogueReader(directory, tokenProvider),
      createKeycloak,
      auditService,
    }),
  );
  return app;
}
