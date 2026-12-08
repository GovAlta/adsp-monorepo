import { createLogger } from '@core-services/core-common';
import * as http from 'http';
import { environment } from './environments/environment';
import { HostTable } from './hostTable';
import { createProxyServer } from './proxyServer';
import { createShutdown } from './shutdown';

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
  // A precaution, not a fix for a failure seen in testing. Node services close idle keep-alive connections after 5 s.
  // Reusing a connection that the service is closing gives the client a 502. A new connection per request costs well
  // under a millisecond inside the cluster. Revisit before high-volume services move behind the proxy (README, Limits).
  agent: new http.Agent({ keepAlive: false }),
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
