import * as dotenv from 'dotenv';
import * as envalid from 'envalid';
import * as util from 'util';

dotenv.config();

export const environment = envalid.cleanEnv(
  process.env,
  {
    KEYCLOAK_ROOT_URL: envalid.str({ default: 'http://localhost:8080' }),
    DIRECTORY_URL: envalid.str({ default: 'http://localhost:3331' }),
    CLIENT_ID: envalid.str({ default: 'urn:ads:platform:event-service' }),
    CLIENT_SECRET: envalid.str(),
    OTEL_EXPORTER_OTLP_ENDPOINT: envalid.str({ default: '' }),
    LOG_LEVEL: envalid.str({ default: 'debug' }),
    AMQP_HOST: envalid.str({ default: 'localhost' }),
    AMQP_USER: envalid.str({ default: 'guest' }),
    AMQP_PASSWORD: envalid.str({ default: 'guest' }),
    AMQP_URL: envalid.str({ default: '' }),
    AMQP_CONSUMER_PRIORITY: envalid.num({ default: 0 }),
    // Bounds a domain event publish. The channel wrapper otherwise queues it until the broker
    // returns, which would hang the awaited send in POST /events. Must stay below the client
    // timeouts of event senders.
    AMQP_PUBLISH_TIMEOUT_MS: envalid.num({ default: 10000 }),
    PORT: envalid.num({ default: 3334 }),
    TRUSTED_PROXY: envalid.str({ default: 'uniquelocal' }),
    ACCESS_AUDIT_LOGIN_FAILURES_PER_MINUTE: envalid.num({ default: 60 }),
    // Unset follows the SDK AUDIT_ENABLED variable, so a default of true would override that kill switch.
    EVENT_AUDIT_ENABLED: envalid.bool({ default: undefined }),
    ACCESS_AUDIT_ENABLED: envalid.bool({ default: undefined }),
  },
  {
    reporter: ({ errors }) => {
      if (Object.keys(errors).length !== 0) {
        console.error(`Invalid env vars: ${util.inspect(errors)}`);
      }
    },
  },
);
