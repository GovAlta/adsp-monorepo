import { AdspId, initializePlatform, instrumentAxios } from '@abgov/adsp-service-sdk';
import { createLogger, createErrorHandler } from '@core-services/core-common';
import * as compression from 'compression';
import * as express from 'express';
import * as helmet from 'helmet';
import { Server } from 'http';
import { hostname } from 'os';
import * as passport from 'passport';
import { createClient } from 'redis';
import { environment } from './environments/environment';
import {
  createAccessHandler,
  createAuthRouter,
  createCsrfOriginCheck,
  createCoreOidcClient,
  createGrafanaAdminClient,
  createGrafanaProxy,
  createMembershipsClient,
  createOpenHandler,
  createRedisGrantStore,
  createSessionMiddleware,
  createSessionStore,
  createTenantGrafanaLifecycle,
  createTenantLookup,
  createTenantProvisionRouter,
  getStatus,
  GrafanaProxy,
  scheduleReconcile,
  TENANT_METRICS_VIEWER_ROLE,
} from './gateway';

const logger = createLogger('tenant-metrics-gateway', environment.LOG_LEVEL);

const DESCRIPTION =
  'Signs users in through the core realm and gives them the tenant Grafana for the tenants they may view metrics of.';

const initializeApp = async (): Promise<{ app: express.Application; grafanaProxy: GrafanaProxy }> => {
  const app = express();

  if (environment.TRUSTED_PROXY) {
    app.set('trust proxy', environment.TRUSTED_PROXY);
  }

  instrumentAxios(logger);

  const serviceId = AdspId.parse(environment.CLIENT_ID);
  const accessServiceUrl = new URL(environment.KEYCLOAK_ROOT_URL);
  const { coreStrategy, directory, healthCheck, tenantService, tokenProvider, traceHandler } = await initializePlatform(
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
      // Bearer tokens are only taken on /gateway/tenants, from tenant service, which holds no role of the gateway: the
      // router accepts only tokens issued to tenant service's client.
      ignoreServiceAud: true,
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
    idpHint: environment.CORE_IDP_HINT || undefined,
  });

  const grantStore = createRedisGrantStore(redisClient);
  const lifecycle = createTenantGrafanaLifecycle({
    logger,
    grafana: createGrafanaAdminClient({
      grafanaUrl: environment.GRAFANA_URL,
      adminLogin: environment.GRAFANA_ADMIN_LOGIN,
    }),
    grantStore,
    tenants: createTenantLookup({ tenantService, directory, tokenProvider }),
    gatewayUrl: environment.GATEWAY_URL,
    adminLogin: environment.GRAFANA_ADMIN_LOGIN,
  });
  if (environment.TENANT_RECONCILE_SECONDS > 0) {
    scheduleReconcile({
      logger,
      lifecycle,
      redisClient,
      intervalMs: environment.TENANT_RECONCILE_SECONDS * 1000,
      owner: hostname(),
    });
  }
  const accessHandler = createAccessHandler({
    logger,
    oidc,
    memberships: createMembershipsClient({ directory, clientId: environment.CLIENT_ID }),
    grantStore,
    viewerRole: `${environment.CLIENT_ID}:${TENANT_METRICS_VIEWER_ROLE}`,
    recheckMs: environment.RECHECK_SECONDS * 1000,
    grantTtlMs: environment.GRANT_TTL_SECONDS * 1000,
    onGrantsChecked: lifecycle.syncUser,
  });
  const sessionMiddleware = createSessionMiddleware({
    store: createSessionStore({
      redisClient,
      storeSecret: environment.STORE_SECRET,
      secretSalt: environment.SECRET_SALT,
    }),
    sessionSecret: environment.SESSION_SECRET,
    idleSeconds: environment.SESSION_IDLE_SECONDS,
  });
  const grafanaProxy = createGrafanaProxy({
    logger,
    grafanaUrl: environment.GRAFANA_URL,
    gatewayUrl: environment.GATEWAY_URL,
    sessionMiddleware,
  });

  app.use(traceHandler);

  app.get('/gateway/health', async (_req, res) => {
    const platform = await healthCheck();
    res.json(platform);
  });

  // Tenant service's calls, with its service account token rather than a session, so ahead of the CSRF check.
  passport.use('core', coreStrategy);
  app.use(
    '/gateway/tenants',
    passport.initialize(),
    createTenantProvisionRouter({
      logger,
      lifecycle,
      gatewayUrl: environment.GATEWAY_URL,
      authenticate: passport.authenticate('core', { session: false }),
    }),
  );

  app.use(createCsrfOriginCheck(logger, environment.GATEWAY_URL));
  app.use(sessionMiddleware);

  // The gateway's own pages. Grafana's responses pass through unchanged, so these headers don't apply to them.
  const gatewayRouter = express.Router();
  gatewayRouter.use(compression(), helmet());
  gatewayRouter.use(createAuthRouter({ logger, oidc, grantStore }));
  gatewayRouter.get('/status', accessHandler, getStatus);
  gatewayRouter.get('/open', accessHandler, createOpenHandler({ dashboardPath: environment.DASHBOARD_PATH }));
  gatewayRouter.use((_req, res) => {
    res.sendStatus(404);
  });
  app.use('/gateway', gatewayRouter);

  // Grafana's own sign-out link signs out of tenant metrics.
  app.get('/logout', (_req, res) => res.redirect('/gateway/logout'));
  app.use(accessHandler, grafanaProxy.web);

  const errorHandler = createErrorHandler(logger);
  app.use(errorHandler);

  return { app, grafanaProxy };
};

initializeApp().then(({ app, grafanaProxy }) => {
  const port = environment.PORT || 3353;

  const server: Server = app.listen(port, () => {
    logger.info(`Listening at http://localhost:${port}`);
  });
  server.on('upgrade', grafanaProxy.upgrade);
  server.on('error', (err) => logger.error(`Error encountered in server: ${err}`));
});
