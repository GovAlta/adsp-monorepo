import * as dotenv from 'dotenv';
import * as envalid from 'envalid';
import * as util from 'util';

dotenv.config();

export const environment = envalid.cleanEnv(
  process.env,
  {
    KEYCLOAK_ROOT_URL: envalid.str({ default: 'http://localhost:8080' }),
    DIRECTORY_URL: envalid.str({ default: 'http://localhost:3331' }),
    CLIENT_ID: envalid.str({ default: 'urn:ads:platform:value-service' }),
    CLIENT_SECRET: envalid.str(),
    LOG_LEVEL: envalid.str({ default: 'debug' }),
    DB_HOST: envalid.str({ default: 'localhost' }),
    DB_PORT: envalid.num({ default: 5432 }),
    DB_NAME: envalid.str({ default: 'values-db' }),
    DB_USER: envalid.str({ default: 'postgres' }),
    DB_PASSWORD: envalid.str({ default: 'guest' }),
    DB_TLS: envalid.bool({ default: false }),
    OTEL_EXPORTER_OTLP_ENDPOINT: envalid.str({ default: '' }),
    PORT: envalid.num({ default: 3336 }),
    TRUSTED_PROXY: envalid.str({ default: 'uniquelocal' }),
    // Unset falls back to the SDK AUDIT_ENABLED variable, which defaults to on.
    VALUE_AUDIT_ENABLED: envalid.bool({ default: undefined }),
    SERVICE_METRIC_ROLLUP_JOB_ENABLED: envalid.bool({ default: false }),
    SERVICE_METRIC_ROLLUP_BACKFILL_ON_STARTUP: envalid.bool({ default: false }),
    SERVICE_METRIC_ROLLUP_TRAILING_DAYS: envalid.num({ default: 3 }),
    // An on-demand rollup job still queued or running after this long is taken to be interrupted and marked failed.
    SERVICE_METRIC_ROLLUP_RUN_TIMEOUT_MINUTES: envalid.num({ default: 60 }),
    METRIC_INTERVAL_ROLLUP_JOB_ENABLED: envalid.bool({ default: true }),
    // clean-code-ignore: RULE-19 — envalid declarations, exercised through the modules that read them.
    METRIC_INTERVAL_ROLLUP_MAX_CHUNK_HOURS: envalid.num({ default: 7 * 24 }),
    METRIC_INTERVAL_ROLLUP_STATEMENT_TIMEOUT_MS: envalid.num({ default: 600000 }), // clean-code-ignore: RULE-19
    // Bounds a distinct count's event log read for history the backfill has not reached yet.
    EVENT_RESOURCE_READ_STATEMENT_TIMEOUT_MS: envalid.num({ default: 60000 }), // clean-code-ignore: RULE-19
    DB_POOL_MAX: envalid.num({ default: 10 }),
  },
  {
    reporter: ({ errors }) => {
      if (Object.keys(errors).length !== 0) {
        console.error(`Invalid env vars: ${util.inspect(errors)}`);
      }
    },
  }
);
