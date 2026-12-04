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
  // A fresh upstream connection per request avoids reusing a socket the service has just closed.
  agent: new http.Agent({ keepAlive: false }),
});
// The upstream service keeps its own request timeout; the proxy must not be the tighter limit.
server.requestTimeout = 0;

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
