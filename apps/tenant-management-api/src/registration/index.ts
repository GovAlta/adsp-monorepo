import type { AuditService, ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import type { Application } from 'express';
import * as passport from 'passport';
import type { Logger } from 'winston';
import { createRegistrationKeycloakFactory } from './keycloak';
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
  auditService: AuditService;
  keycloakRootUrl: string;
}

export async function applyRegistrationMiddleware(
  app: Application,
  { logger, directory, tokenProvider, auditService, keycloakRootUrl }: RegistrationMiddlewareProps,
): Promise<Application> {
  app.use(
    REGISTRATION_API_PATH,
    passport.authenticate(['jwt', 'jwt-tenant'], { session: false }),
    createRegistrationRouter({
      logger,
      store: createRegistrationStore(directory, tokenProvider),
      getActiveCatalogue: createActiveCatalogueReader(directory, tokenProvider),
      createKeycloak: await createRegistrationKeycloakFactory(keycloakRootUrl),
      auditService,
    }),
  );
  return app;
}
