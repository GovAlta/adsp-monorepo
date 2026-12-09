import { AdspId, initializePlatform, instrumentAxios } from '@abgov/adsp-service-sdk';
import { createLogger, createErrorHandler } from '@core-services/core-common';
import * as compression from 'compression';
import * as express from 'express';
import * as helmet from 'helmet';
import { environment } from './environments/environment';
import { TENANT_METRICS_VIEWER_ROLE } from './gateway';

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
  const { healthCheck, traceHandler } = await initializePlatform(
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

  app.use(traceHandler);

  app.get('/health', async (_req, res) => {
    const platform = await healthCheck();
    res.json(platform);
  });

  app.get('/', async (req, res) => {
    const rootUrl = new URL(`${req.protocol}://${req.get('host')}`);
    res.json({
      name: 'Tenant metrics gateway',
      description: DESCRIPTION,
      _links: {
        self: { href: new URL(req.originalUrl, rootUrl).href },
        health: { href: new URL('/health', rootUrl).href },
      },
    });
  });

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
