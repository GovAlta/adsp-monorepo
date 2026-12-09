import { createLogger } from '@core-services/core-common';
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
let ready = false;

const server = createProxyServer({
  hostTable,
  logger,
  isReady: () => ready,
  agent: createUpstreamAgent({ idleTimeoutMs: environment.UPSTREAM_IDLE_TIMEOUT_MS }),
  requestTimeoutMs: environment.REQUEST_TIMEOUT_MS,
});

server.listen(environment.PORT, () => {
  ready = true;
  logger.info(`Proxy listening on port ${environment.PORT} for ${hostTable.size} hosts.`);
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
