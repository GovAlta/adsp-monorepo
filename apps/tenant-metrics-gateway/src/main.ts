import { AdspId, initializePlatform, instrumentAxios } from '@abgov/adsp-service-sdk';
import { createLogger, createErrorHandler } from '@core-services/core-common';
import * as compression from 'compression';
import * as express from 'express';
import * as helmet from 'helmet';
import { createClient } from 'redis';
import { environment } from './environments/environment';
import {
  createAccessHandler,
  createAuthRouter,
  createCoreOidcClient,
  createMembershipsClient,
  createRedisGrantStore,
  createSessionMiddleware,
  createSessionStore,
  getStatus,
  TENANT_METRICS_VIEWER_ROLE,
} from './gateway';

const logger = createLogger('tenant-metrics-gateway', environment.LOG_LEVEL);

const DESCRIPTION =
  'Signs users in through the core realm and gives them the tenant Grafana for the tenants they may view metrics of.';

const initializeApp = async (): Promise<express.Application> => {
  const app = express();

  app.use(compression());
  app.use(helmet());

  if (environment.TRUSTED_PROXY) {
    app.set('trust proxy', environment.TRUSTED_PROXY);
  }

  instrumentAxios(logger);

  const serviceId = AdspId.parse(environment.CLIENT_ID);
  const accessServiceUrl = new URL(environment.KEYCLOAK_ROOT_URL);
  const { directory, healthCheck, traceHandler } = await initializePlatform(
    {
      serviceId,
      displayName: 'Tenant metrics gateway',
      description: DESCRIPTION,
      // Tenant realms created before this was registered get the role from tools/keycloak/backfill-tenant-admin-role.mjs.
      roles: [
        {
          role: TENANT_METRICS_VIEWER_ROLE,
          description: 'Tenant metrics viewer role that allows viewing usage charts of the tenant in tenant Grafana.',
          inTenantAdmin: true,
        },
      ],
      clientSecret: environment.CLIENT_SECRET,
      accessServiceUrl,
      directoryUrl: new URL(environment.DIRECTORY_URL),
    },
    { logger },
  );

  const redisClient = createClient({
    host: environment.REDIS_HOST,
    port: environment.REDIS_PORT,
    password: environment.REDIS_PASSWORD || undefined,
  });
  redisClient.on('error', (err) => {
    logger.error(`Redis client encountered error: ${err}`);
  });

  const oidc = createCoreOidcClient({
    keycloakRootUrl: environment.KEYCLOAK_ROOT_URL,
    clientId: environment.CLIENT_ID,
    clientSecret: environment.CLIENT_SECRET,
    gatewayUrl: environment.GATEWAY_URL,
  });

  const grantStore = createRedisGrantStore(redisClient);
  const accessHandler = createAccessHandler({
    logger,
    oidc,
    memberships: createMembershipsClient({ directory, clientId: environment.CLIENT_ID }),
    grantStore,
    viewerRole: `${environment.CLIENT_ID}:${TENANT_METRICS_VIEWER_ROLE}`,
    recheckMs: environment.RECHECK_SECONDS * 1000,
    grantTtlMs: environment.GRANT_TTL_SECONDS * 1000,
  });

  app.use(traceHandler);

  app.get('/gateway/health', async (_req, res) => {
    const platform = await healthCheck();
    res.json(platform);
  });

  app.use(
    createSessionMiddleware({
      store: createSessionStore({
        redisClient,
        storeSecret: environment.STORE_SECRET,
        secretSalt: environment.SECRET_SALT,
      }),
      sessionSecret: environment.SESSION_SECRET,
      idleSeconds: environment.SESSION_IDLE_SECONDS,
    }),
  );
  app.use('/gateway', createAuthRouter({ logger, oidc, grantStore, gatewayUrl: environment.GATEWAY_URL }));
  app.get('/gateway/status', accessHandler, getStatus);

  const errorHandler = createErrorHandler(logger);
  app.use(errorHandler);

  return app;
};

initializeApp().then((app) => {
  const port = environment.PORT || 3353;

  const server = app.listen(port, () => {
    logger.info(`Listening at http://localhost:${port}`);
  });
  server.on('error', (err) => logger.error(`Error encountered in server: ${err}`));
});
