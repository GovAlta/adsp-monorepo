import { AdspId, initializePlatform, User } from '@abgov/adsp-service-sdk';
import {
  ClientSecretRotationEvents,
  ClientSecretRotationNotificationType,
  resolveConfiguration,
} from '@core-services/client-secret-rotation';
import { createErrorHandler } from '@core-services/core-common';
import { createFileService } from '@core-services/job-common';
import * as cors from 'cors';
import * as compression from 'compression';
import * as helmet from 'helmet';
import * as express from 'express';
import * as healthCheck from 'express-healthcheck';
import { readFile } from 'fs';
import { promisify } from 'util';
import * as passport from 'passport';
import { Strategy as AnonymousStrategy } from 'passport-anonymous';
import { environment } from './environments/environment';
import { createRepositories, disconnect } from './mongo';
import { logger } from './middleware/logger';
import {
  TenantAuditActions,
  TenantCreatedDefinition,
  TenantDeletedDefinition,
  TenantArchivedDefinition,
  TenantRestoredDefinition,
  TenantNameUpdatedDefinition,
  configurationSchema,
  applyTenantMiddleware,
  TenantServiceImpl,
  TenantServiceRoles,
  scheduleTenantPurgeJob,
  scheduleTenantProvisioningRecoveryJob,
  ProvisioningTracker,
  createWorkspaceClientRegistrar,
  createTenantInfoGauge,
  createTenantMetricsProvisioner,
} from './tenant';
import {
  createKeycloakInitialAccessTokens,
  createKeycloakMembershipReader,
  createKeycloakRealmService,
} from './keycloak';
import {
  ACCESS_PAGE_PATH,
  applyRotationMiddleware,
  ClientSecretRotationRoles,
  scheduleCoreClientSecretRotationJob,
  getCoreClientSecretRotationRealmAllowlist,
  createCoreClientSecretRotationFactory,
  createRotationKeycloakFactory,
  createRealmSettingsStore,
  createRotationServiceAccountFactory,
  RotationAuditActions,
  scheduleClientSecretNotifyJob,
} from './rotation';
import { applyCatalogueBodyParser, applyCatalogueMiddleware, registerConfigurationDefinitions } from './catalogue';
import {
  applyRegistrationMiddleware,
  createRegistrationKeycloakFactory,
  RegistrationAuditActions,
} from './registration';
import {
  createRealmPermissionsRulesProvider,
  RealmPermissionsReportFileType,
  scheduleRealmPermissionsMonitorJob,
} from './realm-permissions';
import { createShutdownHandler } from './shutdown';

// Shared by tenant creation and shutdown, so shutdown can wait for realms still being provisioned.
const provisioning = new ProvisioningTracker();

async function initializeApp() {
  const repositories = await createRepositories({ ...environment, logger });

  const app = express();
  app.use(compression());
  app.use(helmet());
  applyCatalogueBodyParser(app);
  app.use(express.json());
  app.use(cors());

  if (environment.TRUSTED_PROXY) {
    app.set('trust proxy', environment.TRUSTED_PROXY);
  }

  const serviceId = AdspId.parse(environment.CLIENT_ID);
  const {
    coreStrategy,
    tenantStrategy,
    tenantHandler,
    eventService,
    auditService,
    configurationHandler,
    directory,
    tokenProvider,
    traceHandler,
    meterProvider,
  } = await initializePlatform(
    {
      serviceId,
      displayName: 'Tenant service',
      description: 'Service for management of ADSP tenants.',
      clientSecret: environment.CLIENT_SECRET,
      directoryUrl: new URL(environment.DIRECTORY_URL),
      accessServiceUrl: new URL(environment.KEYCLOAK_ROOT_URL),
      metrics: environment.OTEL_EXPORTER_OTLP_ENDPOINT,
      configuration: {
        description:
          'Service roles with name, description, and whether the role is part of the tenant administrator role.',
        schema: configurationSchema,
      },
      // Only urn entries register service roles; other keys are realm rotation settings.
      configurationConverter: (c) =>
        Object.entries(c)
          .filter(([k]) => k.startsWith('urn:'))
          .map(([k, v]) => ({ serviceId: AdspId.parse(k), ...v })),
      events: [
        TenantCreatedDefinition,
        TenantDeletedDefinition,
        TenantArchivedDefinition,
        TenantRestoredDefinition,
        TenantNameUpdatedDefinition,
        ...ClientSecretRotationEvents,
      ],
      notifications: [ClientSecretRotationNotificationType],
      fileTypes: [RealmPermissionsReportFileType],
      auditActions: [...TenantAuditActions, ...RotationAuditActions, ...RegistrationAuditActions],
      roles: [
        // Note: Tenant Admin role is a special composite role.
        {
          role: TenantServiceRoles.TenantAdmin,
          description: 'Administrator role for accessing the ADSP tenant admin.',
        },
        {
          role: TenantServiceRoles.PlatformService,
          description: 'Service role for backend services for reading tenants.',
        },
        {
          role: TenantServiceRoles.ApplicationRegistryReader,
          description: 'Service role for the ADSP Proxy to read all application registrations.',
        },
        {
          role: ClientSecretRotationRoles.ClientSecretAdmin,
          description: 'Client secret admin role that grants permission to manage client secret rotation in a realm.',
          // Tenant admins manage the rotation of their own realm.
          inTenantAdmin: true,
        },
        {
          role: TenantServiceRoles.RealmPermissionsReportReader,
          description:
            'Core role that grants access to the realm permissions reports in the platform tenant. The reports list users with their emails.',
        },
      ],
    },
    { logger },
    {
      tenantService: new TenantServiceImpl(repositories.tenantRepository),
    },
  );

  passport.use('jwt', coreStrategy);
  passport.use('jwt-tenant', tenantStrategy);
  passport.use('anonymous', new AnonymousStrategy());

  passport.serializeUser(function (user, done) {
    done(null, user);
  });
  passport.deserializeUser(function (user, done) {
    done(null, user as User);
  });

  app.use(passport.initialize());
  app.use(traceHandler);

  const realmService = createKeycloakRealmService({
    logger,
    KEYCLOAK_ROOT_URL: environment.KEYCLOAK_ROOT_URL,
    noticeJob: {
      clientId: environment.CLIENT_SECRET_ROTATION_NOTICE_JOB_CLIENT_ID,
      scopePrefix: environment.CLIENT_SECRET_ROTATION_NOTICE_JOB_SCOPE_PREFIX,
      scopeAdminClientId: environment.CLIENT_SECRET_ROTATION_SCOPE_ADMIN_CLIENT_ID,
      scopeAdminClientSecret: environment.CLIENT_SECRET_ROTATION_SCOPE_ADMIN_CLIENT_SECRET,
    },
    membershipReader: {
      clientId: environment.TENANT_MEMBERSHIP_READER_CLIENT_ID,
      scopePrefix: environment.TENANT_MEMBERSHIP_READER_SCOPE_PREFIX,
    },
    workspaceRegistrar: {
      clientId: environment.TENANT_UNIFIED_WORKSPACE_REGISTRAR_CLIENT_ID,
      scopePrefix: environment.TENANT_UNIFIED_WORKSPACE_REGISTRAR_SCOPE_PREFIX,
    },
    realmPermissionsMonitor: {
      clientId: environment.REALM_PERMISSIONS_MONITOR_CLIENT_ID,
      scopePrefix: environment.REALM_PERMISSIONS_MONITOR_SCOPE_PREFIX,
    },
    realmAdminScoped: environment.KEYCLOAK_TENANT_REALM_ADMIN_SCOPED_ENABLED,
  });
  const membershipReader = environment.TENANT_MEMBERSHIP_READER_CLIENT_SECRET
    ? createKeycloakMembershipReader({
        logger,
        clientId: environment.TENANT_MEMBERSHIP_READER_CLIENT_ID,
        clientSecret: environment.TENANT_MEMBERSHIP_READER_CLIENT_SECRET,
        scopePrefix: environment.TENANT_MEMBERSHIP_READER_SCOPE_PREFIX,
      })
    : undefined;
  // Needs both the workspace's token handler client and the registrar's secret; without either nothing is registered.
  const workspaceRegistrar =
    environment.TOKEN_HANDLER_UNIFIED_WORKSPACE_CLIENT_ID &&
    environment.TENANT_UNIFIED_WORKSPACE_REGISTRAR_CLIENT_SECRET
      ? createWorkspaceClientRegistrar({
          clientId: environment.TOKEN_HANDLER_UNIFIED_WORKSPACE_CLIENT_ID,
          directory,
          tokenProvider,
          createInitialAccessToken: createKeycloakInitialAccessTokens({
            clientId: environment.TENANT_UNIFIED_WORKSPACE_REGISTRAR_CLIENT_ID,
            clientSecret: environment.TENANT_UNIFIED_WORKSPACE_REGISTRAR_CLIENT_SECRET,
            scopePrefix: environment.TENANT_UNIFIED_WORKSPACE_REGISTRAR_SCOPE_PREFIX,
          }),
        })
      : undefined;
  const tenantMetrics = environment.TENANT_METRICS_GATEWAY_URL
    ? createTenantMetricsProvisioner({ gatewayUrl: environment.TENANT_METRICS_GATEWAY_URL, tokenProvider })
    : undefined;
  applyTenantMiddleware(app, {
    ...repositories,
    logger,
    eventService,
    auditService,
    realmService,
    configurationHandler,
    provisioning,
    membershipReader,
    membershipCacheSkipClients: environment.TENANT_MEMBERSHIP_CACHE_SKIP_CLIENTS.split(',')
      .map((clientId) => clientId.trim())
      .filter(Boolean),
    creationLimitPerUser: environment.TENANT_CREATION_LIMIT_PER_USER,
    workspaceRegistrar,
    tenantMetrics,
  });

  const rotationLinks = {
    portalUrl: new URL(ACCESS_PAGE_PATH, environment.TENANT_WEB_APP_HOST).href,
    runbookUrl: environment.CLIENT_SECRET_ROTATION_RUNBOOK_URL || undefined,
    keycloakUrl: `${environment.KEYCLOAK_ROOT_URL}/auth`,
  };
  const createKeycloak = await createRotationKeycloakFactory(environment.KEYCLOAK_ROOT_URL);
  applyRotationMiddleware(app, {
    logger,
    serviceId,
    directory,
    tokenProvider,
    tenantHandler,
    eventService,
    auditService,
    createKeycloak,
    // Rotation windows use the platform defaults; tenants set their own schedule per realm.
    getConfiguration: async () => resolveConfiguration(undefined),
    links: rotationLinks,
  });

  try {
    await registerConfigurationDefinitions(directory, tokenProvider);
  } catch (err) {
    logger.warn(
      `Failed to register the permission catalogue, application registration and realm permissions monitor definitions: ${err}`,
      {
        context: 'tenant-management-api',
      },
    );
  }
  applyCatalogueMiddleware(app, { logger, directory, tokenProvider, tenantRepository: repositories.tenantRepository });
  applyRegistrationMiddleware(app, {
    logger,
    directory,
    tokenProvider,
    auditService,
    tenantHandler,
    createKeycloak: await createRegistrationKeycloakFactory(environment.KEYCLOAK_ROOT_URL),
    tenantRepository: repositories.tenantRepository,
  });

  if (environment.CLIENT_SECRET_ROTATION_NOTICE_JOB_ENABLED) {
    scheduleClientSecretNotifyJob({
      logger,
      tenantRepository: repositories.tenantRepository,
      createKeycloak: await createRotationServiceAccountFactory(
        environment.KEYCLOAK_ROOT_URL,
        environment.CLIENT_SECRET_ROTATION_NOTICE_JOB_CLIENT_ID,
        environment.CLIENT_SECRET_ROTATION_NOTICE_JOB_CLIENT_SECRET,
        environment.CLIENT_SECRET_ROTATION_NOTICE_JOB_SCOPE_PREFIX,
      ),
      settingsStore: createRealmSettingsStore(directory, tokenProvider, serviceId),
      eventService,
      getConfiguration: async () => resolveConfiguration(undefined),
      links: rotationLinks,
      cron: environment.CLIENT_SECRET_ROTATION_NOTICE_JOB_SCHEDULE,
    });
  }

  if (environment.BROKER_SECRET_ROTATION_JOB_ENABLED) {
    scheduleCoreClientSecretRotationJob({
      logger,
      tenantRepository: repositories.tenantRepository,
      createKeycloak: await createCoreClientSecretRotationFactory(
        environment.KEYCLOAK_ROOT_URL,
        {
          scopeAdminClientId: environment.CLIENT_SECRET_ROTATION_SCOPE_ADMIN_CLIENT_ID,
          scopeAdminClientSecret: environment.CLIENT_SECRET_ROTATION_SCOPE_ADMIN_CLIENT_SECRET,
          rotationClientId: environment.SECRET_ROTATION_CLIENT_ID,
          rotationClientSecret: environment.SECRET_ROTATION_CLIENT_SECRET,
        },
        logger,
      ),
      cron: environment.BROKER_SECRET_ROTATION_JOB_SCHEDULE,
      maxAgeDays: environment.BROKER_SECRET_ROTATION_MAX_AGE_DAYS,
      realmAllowlist: getCoreClientSecretRotationRealmAllowlist(environment.KEYCLOAK_ROOT_URL),
    });
  }

  // The tenant-management-api-job Deployment runs this app with the purge job on and gets no API traffic, so only the
  // API replicas report tenant names.
  if (!environment.TENANT_PURGE_ENABLED) {
    createTenantInfoGauge(meterProvider?.getMeter('tenant-service'), repositories.tenantRepository, logger);
  }

  if (environment.TENANT_PURGE_ENABLED) {
    scheduleTenantPurgeJob({
      serviceId,
      logger,
      tenantRepository: repositories.tenantRepository,
      realmService,
      eventService,
      auditService,
      retentionDays: environment.TENANT_RETENTION_DAYS,
      cron: environment.TENANT_PURGE_SCHEDULE,
    });
  }

  if (environment.TENANT_PROVISIONING_RECOVERY_ENABLED) {
    scheduleTenantProvisioningRecoveryJob({
      serviceId,
      logger,
      tenantRepository: repositories.tenantRepository,
      realmService,
      auditService,
      staleAfterMinutes: environment.TENANT_PROVISIONING_STALE_MINUTES,
      cron: environment.TENANT_PROVISIONING_RECOVERY_SCHEDULE,
    });
  }

  if (environment.REALM_PERMISSIONS_MONITOR_ENABLED) {
    scheduleRealmPermissionsMonitorJob({
      logger,
      tenantRepository: repositories.tenantRepository,
      getRules: createRealmPermissionsRulesProvider(logger, directory, tokenProvider),
      fileService: createFileService({ logger, tokenProvider, directory }),
      getFileServiceUrl: () => directory.getServiceUrl(AdspId.parse('urn:ads:platform:file-service')),
      reportTenantRealm: environment.REALM_PERMISSIONS_REPORT_TENANT_REALM,
      cron: environment.REALM_PERMISSIONS_MONITOR_SCHEDULE,
      keycloak: {
        rootUrl: environment.KEYCLOAK_ROOT_URL,
        clientId: environment.REALM_PERMISSIONS_MONITOR_CLIENT_ID,
        clientSecret: environment.REALM_PERMISSIONS_MONITOR_CLIENT_SECRET,
        scopePrefix: environment.REALM_PERMISSIONS_MONITOR_SCOPE_PREFIX,
      },
    });
  }

  const errorHandler = createErrorHandler(logger);
  app.use(errorHandler);

  app.get('/', async (req, res) => {
    const rootUrl = new URL(`${req.protocol}://${req.get('host')}`);
    res.json({
      name: 'Tenant service',
      description: 'Service for management of ADSP tenants.',
      _links: {
        self: { href: new URL(req.originalUrl, rootUrl).href },
        health: { href: new URL('/health', rootUrl).href },
        docs: { href: new URL('/swagger/docs/v1', rootUrl).href },
      },
    });
  });

  app.use('/health', healthCheck());

  const swagger = JSON.parse(await promisify(readFile)(`${__dirname}/swagger.json`, 'utf8'));
  app.use('/swagger/docs/v1', (_req, res) => {
    res.json(swagger);
  });

  return { app, auditService };
}

initializeApp()
  .then(({ app, auditService }) => {
    const port = environment.PORT || 3333;

    const server = app.listen(port, () => {
      logger.info(`Listening at http://localhost:${port}/api`);
    });

    const handleExit = createShutdownHandler({
      logger,
      server,
      provisioning,
      auditService,
      timeoutMs: environment.TENANT_PROVISIONING_SHUTDOWN_TIMEOUT_MS,
      disconnect,
      exit: (code) => process.exit(code),
    });

    process.on('SIGINT', async () => {
      handleExit('Tenant management api exit, Byte', 1, null);
    });
    process.on('SIGTERM', async () => {
      handleExit('Tenant management api was termination, Byte', 1, null);
    });
    process.on('uncaughtException', async (err: Error) => {
      handleExit('Tenant management api Uncaught exception', 1, err);
    });
  })
  .catch((err) => logger.error(err));
