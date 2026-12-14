import { adspId, initializePlatform } from '@abgov/adsp-service-sdk';
import { createLogger } from '@core-services/core-common';
import {
  ConfigurationLoader,
  createCatalogueSource,
  createConfigurationLoader,
  createRegistrySource,
  createTenantSource,
  limitRequestTime,
} from './authorization';
import { environment } from './environments/environment';
import { HostTable } from './hostTable';
import { createProxyServer } from './proxyServer';
import { createShutdown } from './shutdown';
import { createUpstreamAgent } from './upstreamAgent';

const logger = createLogger('adsp-proxy', environment.LOG_LEVEL);

function loadHostTable(): HostTable {
  try {
    return HostTable.parse(environment.HOST_TABLE);
  } catch (err) {
    logger.error(`Proxy cannot start: ${err.message}`);
    process.exit(1);
  }
}

const hostTable = loadHostTable();
// Listening and not shutting down; the proxy is ready only when the authorization configuration has also loaded.
let ready = false;
let loader: ConfigurationLoader | undefined;

const server = createProxyServer({
  hostTable,
  logger,
  isReady: () => ready && loader?.isLoaded() === true,
  agent: createUpstreamAgent({ idleTimeoutMs: environment.UPSTREAM_IDLE_TIMEOUT_MS }),
  requestTimeoutMs: environment.REQUEST_TIMEOUT_MS,
});

server.listen(environment.PORT, () => {
  ready = true;
  logger.info(`Proxy listening on port ${environment.PORT} for ${hostTable.size} hosts.`);
});

const CONFIGURATION_REQUEST_TIMEOUT_MS = 10000;

async function startAuthorization(): Promise<ConfigurationLoader> {
  limitRequestTime(CONFIGURATION_REQUEST_TIMEOUT_MS);
  const { directory, tokenProvider, tenantService } = await initializePlatform(
    {
      serviceId: adspId`urn:ads:platform:adsp-proxy`,
      displayName: 'ADSP proxy',
      description: 'Proxy in front of ADSP services that authorizes requests from registered applications.',
      clientSecret: environment.CLIENT_SECRET,
      accessServiceUrl: new URL(environment.KEYCLOAK_ROOT_URL),
      directoryUrl: new URL(environment.DIRECTORY_URL),
      ignoreServiceAud: true,
    },
    logger,
  );

  const configurationLoader = createConfigurationLoader({
    registrySource: createRegistrySource(directory, tokenProvider),
    catalogueSource: createCatalogueSource(directory, tokenProvider),
    tenantSource: createTenantSource(tenantService),
    logger,
    pollMs: environment.CONFIGURATION_POLL_MS,
    maxAgeMs: environment.CONFIGURATION_MAX_AGE_MS,
  });
  configurationLoader.start();
  return configurationLoader;
}

startAuthorization()
  .then((started) => (loader = started))
  .catch((err) => {
    logger.error(`Proxy cannot start the platform SDK: ${err.message}`);
    process.exit(1);
  });

const shutdown = createShutdown({
  server,
  setReady: (value) => (ready = value),
  delayMs: environment.SHUTDOWN_DELAY_MS,
  drainMs: environment.SHUTDOWN_DRAIN_MS,
  exit: (code) => process.exit(code),
  logger,
});
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
