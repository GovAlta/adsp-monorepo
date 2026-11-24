import {
  AdspId,
  AuditService,
  initializePlatform,
  instrumentAxios,
  ServiceMetricsValueDefinition,
} from '@abgov/adsp-service-sdk';
import type { User } from '@abgov/adsp-service-sdk';
import { createLogger, createErrorHandler, UnauthorizedError } from '@core-services/core-common';
import * as compression from 'compression';
import * as cors from 'cors';
import * as express from 'express';
import { readFile } from 'fs';
import * as helmet from 'helmet';
import { createServer, Server } from 'http';
import * as passport from 'passport';
import { Strategy as AnonymousStrategy } from 'passport-anonymous';
import { Server as IoServer, Socket } from 'socket.io';
import { promisify } from 'util';
import { environment } from './environments/environment';
import {
  AgentAttachmentsFileType,
  AgentAuditActions,
  AgentConfigurations,
  AgentJobFinishedDefinition,
  AgentJobFinishedNotificationType,
  AgentServiceConfiguration,
  applyAgentMiddleware,
  createAgentQueue,
  configurationSchema,
  CoreAgents,
  createUsageLedger,
  ModelUsageReporter,
  ModelUsageValueDefinition,
  ServiceRoles,
  setUsageLedger,
  ThreadCreatedDefinition,
  ThreadDeletedDefinition,
  WorkspaceCreatedDefinition,
  WorkspaceCreationFailedDefinition,
} from './agent';
import { assertWorkspaceEnvironment } from './agent/workspace';
import { fromSocketHandshake, REQ_SOCKET_PROP } from './socket';

const logger = createLogger('agent-service', environment.LOG_LEVEL);
assertWorkspaceEnvironment();

const initializeApp = async (): Promise<{ server: Server; auditService: AuditService; stopQueue: () => Promise<void> }> => {
  const app = express();
  const server = createServer(app);

  app.use(compression());
  app.use(helmet());
  app.use(express.json({ limit: environment.AGENT_JSON_BODY_LIMIT }));
  app.use(cors());

  if (environment.TRUSTED_PROXY) {
    app.set('trust proxy', environment.TRUSTED_PROXY);
  }

  instrumentAxios(logger);

  const serviceId = AdspId.parse(environment.CLIENT_ID);
  const accessServiceUrl = new URL(environment.KEYCLOAK_ROOT_URL);
  const {
    coreStrategy,
    tenantStrategy,
    directory,
    tokenProvider,
    tenantService,
    configurationHandler,
    metricsHandler,
    tenantHandler,
    healthCheck,
    traceHandler,
    eventService,
    auditService,
    configurationService,
  } = await initializePlatform(
    {
      serviceId,
      clientSecret: environment.CLIENT_SECRET,
      accessServiceUrl,
      directoryUrl: new URL(environment.DIRECTORY_URL),
      displayName: 'Agent service',
      description: 'Service for AI agents.',
      roles: [
        {
          role: ServiceRoles.AgentUser,
          description: 'Role for users with access to agents.',
          inTenantAdmin: true,
        },
        {
          role: ServiceRoles.AgentTool,
          description:
            'Agent tool role assigned to agent service service account. Used to grant resource access to agent tools.',
        },
      ],
      events: [
        WorkspaceCreatedDefinition,
        WorkspaceCreationFailedDefinition,
        ThreadCreatedDefinition,
        ThreadDeletedDefinition,
        AgentJobFinishedDefinition,
      ],
      notifications: [AgentJobFinishedNotificationType],
      fileTypes: [AgentAttachmentsFileType],
      values: [ServiceMetricsValueDefinition, ModelUsageValueDefinition],
      configuration: {
        schema: configurationSchema,
        description: 'Configuration of agents.',
      },
      useLongConfigurationCacheTTL: true,
      enableConfigurationInvalidation: true,
      combineConfiguration: (tenant: AgentConfigurations, core: AgentConfigurations, tenantId) =>
        new AgentServiceConfiguration(
          logger,
          directory,
          tokenProvider,
          eventService,
          tenantId,
          tenant,
          core,
          auditService,
        ),
      tracing: environment.OTEL_EXPORTER_OTLP_ENDPOINT,
      metrics: environment.OTEL_EXPORTER_OTLP_ENDPOINT,
      additionalExtractors: [fromSocketHandshake],
      serviceConfigurations: [{ serviceId, configuration: CoreAgents }],
      auditActions: AgentAuditActions,
      // Tool calls can be high volume, so audit events are sent in batches.
      audit: { batchSize: 100, enabled: environment.AGENT_AUDIT_ENABLED },
    },
    { logger },
  );

  passport.use('core', coreStrategy);
  passport.use('tenant', tenantStrategy);
  passport.use(new AnonymousStrategy());
  passport.serializeUser(function (user, done) {
    done(null, user);
  });

  passport.deserializeUser(function (user, done) {
    done(null, user as User);
  });

  app.use(passport.initialize());
  app.use(traceHandler);

  const ioServer = new IoServer(server, {
    serveClient: false,
    cors: {
      credentials: true,
      origin: true,
    },
    maxHttpBufferSize: environment.AGENT_SOCKET_MAX_BUFFER_SIZE,
  });

  const wrapForIo = (handler: express.RequestHandler) => (socket: Socket, next) => {
    const request = socket.request as express.Request;
    request[REQ_SOCKET_PROP] = socket;

    handler(
      request,
      {
        // Passport JS calls end w/ 401 when all authenticators fail.
        end: () => next(new UnauthorizedError('User not authorized to connect.')),
      } as unknown as express.Response,
      next,
    );
  };

  // Connections on default namespace for cross-tenant.
  const defaultIo = ioServer.of('/');
  defaultIo.use(wrapForIo(passport.initialize()));
  defaultIo.use(wrapForIo(passport.authenticate(['core', 'tenant'], { session: false })));
  defaultIo.use(wrapForIo(configurationHandler));

  // Connections on namespace correspond to tenants.
  const io = ioServer.of(/^\/[a-zA-Z0-9- ]+$/);
  io.use(wrapForIo(passport.initialize()));
  io.use(wrapForIo(passport.authenticate(['core', 'tenant'], { session: false })));
  io.use(wrapForIo(configurationHandler));

  // Live usage of the model key; the underscore keeps the name out of the tenant namespaces above.
  const keyUsageIo = ioServer.of('/_key-usage');
  keyUsageIo.use(wrapForIo(passport.initialize()));
  keyUsageIo.use(wrapForIo(passport.authenticate(['core', 'tenant'], { session: false })));

  const usageLedger = await createUsageLedger(logger);
  setUsageLedger(usageLedger);
  new ModelUsageReporter({ logger, directory, tokenProvider }).start(usageLedger);

  // Big requests wait in a queue and a worker runs them in the background, with the same agents a live chat uses.
  const queue = await createAgentQueue({
    logger,
    directory,
    tokenProvider,
    eventService,
    ledger: usageLedger,
    getBroker: async (tenantId, agentId) =>
      (
        await configurationService.getServiceConfiguration<AgentServiceConfiguration, AgentServiceConfiguration>(
          undefined,
          tenantId,
        )
      ).getAgent(agentId),
  });
  queue?.notifier.attach([defaultIo, io]);
  queue?.worker.start();

  app.use(
    '/agent',
    metricsHandler,
    passport.authenticate(['core', 'tenant'], { session: false }),
    tenantHandler,
    configurationHandler,
  );

  applyAgentMiddleware(app, [defaultIo, io], {
    logger,
    directory,
    tokenProvider,
    tenantService,
    usageLedger,
    keyUsageIo,
    queue,
  });

  const swagger = JSON.parse(await promisify(readFile)(`${__dirname}/swagger.json`, 'utf8'));
  app.use('/swagger/docs/v1', (_req, res) => {
    res.json(swagger);
  });

  app.get('/health', async (_req, res) => {
    const platform = await healthCheck();
    res.json(platform);
  });

  app.get('/', async (req, res) => {
    const rootUrl = new URL(`${req.protocol}://${req.get('host')}`);
    res.json({
      name: 'Agent service',
      description: 'Put a description of the service here.',
      _links: {
        self: { href: new URL(req.originalUrl, rootUrl).href },
        health: { href: new URL('/health', rootUrl).href },
        api: { href: new URL('/agent/v1', rootUrl).href },
        docs: { href: new URL('/swagger/docs/v1', rootUrl).href },
      },
    });
  });

  const errorHandler = createErrorHandler(logger);
  app.use(errorHandler);

  return { server, auditService, stopQueue: async () => queue?.worker.stop() };
};

// Node exits immediately on SIGTERM by default, which would abandon a form generation run mid-build.
const SHUTDOWN_DRAIN_MS = 15 * 60 * 1000;
// Longest the process waits for the request queue to put its running requests back in line.
const QUEUE_STOP_MS = 15 * 1000;

/**
 * Holds any process.exit until the work is done, or the time is up. Mastra's MCP client uses exit-hook, which ends the
 * process on SIGTERM as soon as its own hooks finish, whatever other SIGTERM listeners are still doing.
 */
function holdExitUntil(work: Promise<unknown>, maxMs: number): void {
  const exit = process.exit.bind(process);
  const settled = Promise.race([work.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, maxMs))]);
  process.exit = ((code?: number) => {
    void settled.then(() => exit(code));
  }) as typeof process.exit;
}

initializeApp().then(({ server: app, auditService, stopQueue }) => {
  const port = environment.PORT || 3380;

  const server = app.listen(port, () => {
    logger.info(`Listening at http://localhost:${port}`);
  });
  server.on('error', (err) => logger.error(`Error encountered in server: ${err}`));

  // Send audit events still waiting in a partial batch.
  const exit = () => void auditService.flush().finally(() => process.exit(0));

  process.on('SIGTERM', () => {
    logger.info('SIGTERM received; refusing new connections and draining in-flight agent runs.');
    // Queued requests that are running go straight back in line, so the next pod continues them. That happens before
    // the server closes, since closing exits as soon as no connection is open.
    const queueStopped = stopQueue().catch((err) => logger.warn(`Stopping the request queue failed: ${err}`));
    holdExitUntil(queueStopped, QUEUE_STOP_MS);
    void queueStopped.finally(() => server.close(exit));
    setTimeout(() => {
      logger.warn('Drain window elapsed; exiting with agent runs still open.');
      exit();
    }, SHUTDOWN_DRAIN_MS).unref();
  });
});
