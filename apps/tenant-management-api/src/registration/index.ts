import { AdspId, AuditService, ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import type { Application, RequestHandler } from 'express';
import * as passport from 'passport';
import type { Logger } from 'winston';
import type { TenantRepository } from '../tenant/repository/tenant';
import type { CreateRegistrationKeycloak } from './keycloak';
import { createRegistryRouter } from './registry';
import { createRegistrationRouter, REGISTRATION_API_PATH } from './router';
import { createActiveCatalogueReader, createRegistrationStore } from './store';

export * from './audit';
export * from './clients';
export * from './keycloak';
export * from './registry';
export * from './router';
export * from './store';

interface RegistrationMiddlewareProps {
  logger: Logger;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  auditService: Pick<AuditService, 'record'>;
  tenantHandler: RequestHandler;
  createKeycloak: CreateRegistrationKeycloak;
  tenantRepository: Pick<TenantRepository, 'find'>;
}

// A tenant ID of a scope is the tenant's URN, for example urn:ads:platform:tenant-service:v2:/tenants/<id>.
export function createTenantExists(tenantRepository: Pick<TenantRepository, 'find'>) {
  return async (tenantId: string): Promise<boolean> => {
    let id: AdspId;
    try {
      id = AdspId.parse(tenantId);
    } catch {
      return false;
    }
    const objectId = id.resource?.startsWith('/tenants/') ? id.resource.split('/').pop() : undefined;
    // An empty idEquals is ignored by the repository, which then lists every tenant.
    if (id.service !== 'tenant-service' || !objectId) {
      return false;
    }
    const [tenant] = await tenantRepository.find({ idEquals: objectId });
    // Overlap checks compare tenant IDs as strings, so only the canonical form counts.
    return !!tenant && tenantId === `urn:ads:platform:tenant-service:v2:/tenants/${tenant.id}`;
  };
}

export function applyRegistrationMiddleware(
  app: Application,
  {
    logger,
    directory,
    tokenProvider,
    auditService,
    tenantHandler,
    createKeycloak,
    tenantRepository,
  }: RegistrationMiddlewareProps,
): Application {
  const store = createRegistrationStore(directory, tokenProvider);
  app.use(
    REGISTRATION_API_PATH,
    passport.authenticate(['jwt', 'jwt-tenant'], { session: false }),
    tenantHandler,
    createRegistryRouter({ store }),
    createRegistrationRouter({
      logger,
      store,
      getActiveCatalogue: createActiveCatalogueReader(directory, tokenProvider),
      tenantExists: createTenantExists(tenantRepository),
      createKeycloak,
      auditService,
    }),
  );
  return app;
}
