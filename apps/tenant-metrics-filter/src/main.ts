import { createLogger } from '@core-services/core-common';
import * as express from 'express';
import { createClient } from 'redis';
import { environment } from './environments/environment';
import { createFilterHandler, createPrometheusParser, createRedisGrantReader, parseApprovedMetrics } from './filter';

const logger = createLogger('tenant-metrics-filter', environment.LOG_LEVEL);

const app = express();

const redisClient = createClient({
  host: environment.REDIS_HOST,
  port: environment.REDIS_PORT,
  password: environment.REDIS_PASSWORD || undefined,
});
redisClient.on('error', (err) => {
  logger.error(`Redis client encountered error: ${err}`);
});

const approved = parseApprovedMetrics(environment.APPROVED_METRICS);
logger.info(`Tenants may query ${approved.size} approved metric(s).`);

app.get('/health', (_req, res) => {
  res.json({ redis: redisClient.connected });
});

// Everything else is a Prometheus API request from tenant Grafana.
app.use(
  createFilterHandler({
    logger,
    readGrants: createRedisGrantReader(redisClient),
    parse: createPrometheusParser(environment.PROMETHEUS_URL),
    approved,
    upstreamUrl: environment.PROM_LABEL_PROXY_URL,
    token: environment.GRAFANA_TOKEN || undefined,
  }),
);

const server = app.listen(environment.PORT, () => {
  logger.info(`Listening at http://localhost:${environment.PORT}`);
});
server.on('error', (err) => logger.error(`Error encountered in server: ${err}`));
