import * as dotenv from 'dotenv';
import * as envalid from 'envalid';
import * as util from 'util';

dotenv.config();

export const environment = envalid.cleanEnv(
  process.env,
  {
    // The tenant metrics gateway's Redis, where it keeps each user's grants.
    REDIS_HOST: envalid.str({ default: 'tenant-metrics-gateway-redis' }),
    REDIS_PORT: envalid.num({ default: 6379 }),
    REDIS_PASSWORD: envalid.str({ default: '' }),
    // The prom-label-proxy sidecar, which enforces adsp_tenant_id from the X-Adsp-Tenant headers.
    PROM_LABEL_PROXY_URL: envalid.url({ default: 'http://127.0.0.1:8081' }),
    // Prometheus, only to parse queries (/api/v1/parse_query); data always goes through prom-label-proxy.
    PROMETHEUS_URL: envalid.url({ default: 'http://prometheus:9090' }),
    // Comma separated Prometheus metric names tenants may query; empty uses the built-in list of usage metrics.
    APPROVED_METRICS: envalid.str({ default: '' }),
    // Optional shared token that tenant Grafana's data source sends in X-Tenant-Metrics-Token, as a second lock next to
    // the network policy.
    GRAFANA_TOKEN: envalid.str({ default: '' }),
    LOG_LEVEL: envalid.str({ default: 'debug' }),
    PORT: envalid.num({ default: 3354 }),
  },
  {
    reporter: ({ errors }) => {
      if (Object.keys(errors).length !== 0) {
        console.error(`Invalid env vars: ${util.inspect(errors)}`);
      }
    },
  },
);
