import * as express from 'express';
import { readFile } from 'fs';
import { promisify } from 'util';
import * as passport from 'passport';
import * as compression from 'compression';
import * as helmet from 'helmet';
import * as cors from 'cors';
import { assertAuthenticatedHandler, createErrorHandler, createShutdownHandler } from '@core-services/core-common';
import { environment } from './environments/environment';
import { logger } from './logger';
import {
  applyValuesMiddleware,
  configurationSchema,
  Namespace,
  NamespaceEntity,
  ServiceUserRoles,
  ValueAuditActions,
  ValueWrittenDefinition,
} from './values';
import { createRepositories } from './timescale';
import { adspId, AdspId, initializePlatform, instrumentAxios } from '@abgov/adsp-service-sdk';
import { AjvValueValidationService } from './ajv';
import type { User } from '@abgov/adsp-service-sdk';
import { scheduleServiceMetricRollupJob } from './values/jobs/serviceMetricRollup';
import { deleteOldServiceMetricRollupJobs, failInterruptedServiceMetricRollupJobs } from './values/jobs/serviceMetricRollupRun';
import { scheduleMetricIntervalRollupJob } from './values/jobs/metricIntervalRollup';
import { scheduleEventResourceRollupJob } from './values/jobs/eventResourceRollup'; // clean-code-ignore: RULE-19 — app bootstrap; the job is covered in values/jobs/eventResourceRollup.spec.ts.

const initializeApp = async () => {
  const app = express();

  app.use(compression());
  app.use(helmet());
  // Location is exposed so a browser client can follow a 202 to the job it should poll.
  app.use(cors({ exposedHeaders: ['Location'] }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ limit: '1mb', extended: true }));

  if (environment.TRUSTED_PROXY) {
    app.set('trust proxy', environment.TRUSTED_PROXY);
  }

  instrumentAxios(logger);

  const serviceId = AdspId.parse(environment.CLIENT_ID);

  const repositories = await createRepositories({ ...environment, logger });

  const {
    // clean-code-ignore: RULE-19 — app bootstrap; routes are covered in router/definition.spec.ts.
    coreStrategy,
    tenantStrategy,
    tenantHandler,
    configurationHandler,
    eventService,
    auditService,
    healthCheck,
    traceHandler,
    directory,
    tokenProvider,
    shutdownTelemetry,
  } = await initializePlatform(
    {
      serviceId,
      displayName: 'Value service',
      description: 'Service for time-series values.',
      roles: [
        {
          role: ServiceUserRoles.Reader,
          description: 'Reader role for accessing values.',
          inTenantAdmin: true,
        },
        {
          role: ServiceUserRoles.Writer,
          description: 'Writer role for writing new values.',
        },
        {
          // clean-code-ignore: RULE-19 — app bootstrap; role usage is covered in router/value.spec.ts.
          role: ServiceUserRoles.PlatformMetricsReader,
          description: 'Reader role for accessing platform-scoped, cross-tenant metric data.',
        },
      ],
      configuration: {
        description: 'Definitions for values including write schema and option to enable write events.',
        schema: configurationSchema,
      },
      events: [ValueWrittenDefinition],
      auditActions: ValueAuditActions,
      audit: { enabled: environment.VALUE_AUDIT_ENABLED },
      clientSecret: environment.CLIENT_SECRET,
      directoryUrl: new URL(environment.DIRECTORY_URL),
      accessServiceUrl: new URL(environment.KEYCLOAK_ROOT_URL),
      configurationConverter: (config: Record<string, Namespace>, tenantId) => {
        return config
          ? Object.getOwnPropertyNames(config).reduce(
              (namespaces, namespace) => ({
                ...namespaces,
                [namespace]: new NamespaceEntity(
                  new AjvValueValidationService(logger),
                  repositories.valueRepository,
                  config[namespace],
                  tenantId,
                ),
              }),
              {},
            )
          : null;
      },
      combineConfiguration: (
        tenantConfig: Record<string, NamespaceEntity>,
        coreConfig: Record<string, NamespaceEntity>,
      ) => [
        {
          ...tenantConfig,
          ...coreConfig,
        },
      ],
      useLongConfigurationCacheTTL: true,
      enableConfigurationInvalidation: true,
      tracing: environment.OTEL_EXPORTER_OTLP_ENDPOINT,
      metrics: environment.OTEL_EXPORTER_OTLP_ENDPOINT,
      serviceConfigurations: [
        {
          serviceId: adspId`urn:ads:platform:cache-service`,
          configuration: {
            targets: {
              [`${serviceId}`]: {},
              [`${serviceId}:v1`]: {},
            },
          },
        },
      ],
    },
    { logger },
  );

  passport.use('core', coreStrategy);
  passport.use('tenant', tenantStrategy);

  passport.serializeUser(function (user, done) {
    done(null, user);
  });

  passport.deserializeUser(function (user, done) {
    done(null, user as User);
  });

  app.use(passport.initialize());
  app.use(traceHandler);
  app.use(
    '/value',
    passport.authenticate(['core', 'tenant'], { session: false }),
    assertAuthenticatedHandler,
    tenantHandler,
    configurationHandler,
  );

  applyValuesMiddleware(app, {
    logger,
    repository: repositories.valueRepository,
    serviceMetricRollupRepository: repositories.serviceMetricRollupRepository,
    serviceMetricRollupTrailingDays: environment.SERVICE_METRIC_ROLLUP_TRAILING_DAYS,
    serviceMetricRollupJobRepository: repositories.serviceMetricRollupJobRepository,
    serviceMetricRollupJobTimeoutMinutes: environment.SERVICE_METRIC_ROLLUP_RUN_TIMEOUT_MINUTES,
    eventResourceRollupRepository: repositories.eventResourceRollupRepository,
    eventService,
    auditService,
    directory,
    tokenProvider,
    validationService: new AjvValueValidationService(logger),
  });

  // On-demand rollup jobs left running by a stopped replica would otherwise stay queued or running for good,
  // and finished ones would pile up; both are tidied at startup.
  await failInterruptedServiceMetricRollupJobs(
    repositories.serviceMetricRollupJobRepository,
    logger,
    environment.SERVICE_METRIC_ROLLUP_RUN_TIMEOUT_MINUTES,
  )
    .then(() => deleteOldServiceMetricRollupJobs(repositories.serviceMetricRollupJobRepository, logger))
    .catch((err) => logger.warn(`Could not tidy service metric rollup jobs. ${err}`, { context: 'main' }));

  if (environment.SERVICE_METRIC_ROLLUP_JOB_ENABLED) {
    await scheduleServiceMetricRollupJob({
      logger,
      repository: repositories.serviceMetricRollupRepository,
      trailingDays: environment.SERVICE_METRIC_ROLLUP_TRAILING_DAYS,
      backfillOnStartup: environment.SERVICE_METRIC_ROLLUP_BACKFILL_ON_STARTUP,
    });
  }

  if (environment.METRIC_INTERVAL_ROLLUP_JOB_ENABLED) {
    // clean-code-ignore: RULE-19 — app bootstrap; the job it wires up is covered in its own spec.
    scheduleMetricIntervalRollupJob({
      logger,
      repository: repositories.metricIntervalRollupRepository,
      maxChunkHours: environment.METRIC_INTERVAL_ROLLUP_MAX_CHUNK_HOURS,
    });
    // Rides on the same switch and chunk cap: it is the same kind of bounded, locked backfill, and
    // an environment that has the interval rollups wants the report counts they sit beside.
    scheduleEventResourceRollupJob({
      logger,
      repository: repositories.eventResourceRollupRepository,
      maxChunkHours: environment.METRIC_INTERVAL_ROLLUP_MAX_CHUNK_HOURS,
    });
  }

  const swagger = JSON.parse(await promisify(readFile)(`${__dirname}/swagger.json`, 'utf8'));
  app.use('/swagger/docs/v1', (_req, res) => {
    res.json(swagger);
  });

  app.use('/health', async (_req, res) => {
    const platform = await healthCheck();
    res.json({
      db: await repositories.isConnected(),
      ...platform,
    });
  });

  app.get('/', async (req, res) => {
    const rootUrl = new URL(`${req.protocol}://${req.get('host')}`);
    res.json({
      name: 'Value service',
      description: 'Service for time-series values.',
      _links: {
        self: { href: new URL(req.originalUrl, rootUrl).href },
        health: { href: new URL('/health', rootUrl).href },
        api: { href: new URL('/value/v1', rootUrl).href },
        docs: { href: new URL('/swagger/docs/v1', rootUrl).href },
      },
    });
  });

  const errorHandler = createErrorHandler(logger);
  app.use(errorHandler);

  return { app, auditService, shutdownTelemetry };
};

initializeApp().then(({ app, auditService, shutdownTelemetry }) => {
  const port = process.env.PORT || 3336;

  const server = app.listen(port, () => {
    logger.info(`Listening at http://localhost:${port}`);
  });
  server.on('error', (err) => logger.error(`Error encountered in server: ${err}`));

  // Stop accepting requests, then deliver any buffered audit events before the process exits.
  const shutdown = createShutdownHandler({
    serviceName: 'Value service',
    server,
    auditService,
    shutdownTelemetry,
    logger,
  });
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
});
