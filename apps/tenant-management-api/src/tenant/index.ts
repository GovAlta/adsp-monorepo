import { AuditService, EventService } from '@abgov/adsp-service-sdk';
import { Application, RequestHandler } from 'express';
import * as passport from 'passport';
import { Logger } from 'winston';
import { TenantDeletionRegistry } from './deletionRegistry';
import { ProvisioningTracker } from './provisioning';
import { TenantRepository } from './repository';
import { createTenantRouter, createTenantV2Router } from './router';
import { RealmService } from './services';
import { MembershipReader, TenantMetricsProvisioner, WorkspaceClientRegistrar } from './types';
export * from './audit';
export * from './configuration';
export * from './deletionRegistry';
export * from './events';
export * from './jobs';
export * from './metrics';
export * from './models';
export * from './provisioning';
export * from './repository';
export * from './roles';
export * from './services';
export * from './tenantMetrics';
export * from './types';
export * from './workspaceClient';

interface TenantMiddlewareProps {
  logger: Logger;
  tenantRepository: TenantRepository;
  eventService: EventService;
  auditService: AuditService;
  configurationHandler: RequestHandler;
  realmService: RealmService;
  provisioning: ProvisioningTracker;
  membershipReader?: MembershipReader;
  membershipCacheSkipClients?: string[];
  creationLimitPerUser?: number;
  workspaceRegistrar?: WorkspaceClientRegistrar;
  tenantMetrics?: TenantMetricsProvisioner;
  deletionRegistry?: TenantDeletionRegistry;
}

export function applyTenantMiddleware(
  app: Application,
  {
    logger,
    tenantRepository,
    configurationHandler,
    eventService,
    auditService,
    realmService,
    provisioning,
    membershipReader,
    membershipCacheSkipClients,
    creationLimitPerUser,
    workspaceRegistrar,
    tenantMetrics,
    deletionRegistry,
  }: TenantMiddlewareProps,
): Application {
  const tenantRouter = createTenantRouter({
    tenantRepository,
    eventService,
    realmService,
    auditService,
    provisioning,
    creationLimitPerUser,
    workspaceRegistrar,
    tenantMetrics,
    deletionRegistry,
  });
  const tenantV2Router = createTenantV2Router({
    logger,
    tenantRepository,
    realmService,
    eventService,
    auditService,
    provisioning,
    membershipReader,
    membershipCacheSkipClients,
    creationLimitPerUser,
    workspaceRegistrar,
    tenantMetrics,
    deletionRegistry,
  });

  app.use(
    '/api/tenant/v1',
    passport.authenticate(['jwt', 'jwt-tenant'], { session: false }),
    configurationHandler,
    tenantRouter,
  );
  app.use(
    '/api/tenant/v2',
    passport.authenticate(['jwt', 'jwt-tenant', 'anonymous'], { session: false }),
    configurationHandler,
    tenantV2Router,
  );

  return app;
}
