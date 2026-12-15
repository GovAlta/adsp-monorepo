import * as dotenv from 'dotenv';
import * as envalid from 'envalid';
import * as util from 'util';

dotenv.config();

export const environment = envalid.cleanEnv(
  process.env,
  {
    PORT: envalid.num({ default: 3333 }),
    LOG_LEVEL: envalid.str({ default: 'info' }),
    HOST_TABLE: envalid.str({ default: '[]' }),
    REQUEST_TIMEOUT_MS: envalid.num({ default: 310000 }),
    SHUTDOWN_DELAY_MS: envalid.num({ default: 5000 }),
    SHUTDOWN_DRAIN_MS: envalid.num({ default: 110000 }),
    UPSTREAM_IDLE_TIMEOUT_MS: envalid.num({ default: 4000 }),
    KEYCLOAK_ROOT_URL: envalid.str({ default: 'https://access.adsp-dev.gov.ab.ca' }),
    DIRECTORY_URL: envalid.str({ default: 'https://localhost:3331' }),
    CLIENT_SECRET: envalid.str({ default: '' }),
    CONFIGURATION_POLL_MS: envalid.num({ default: 5000 }),
    CONFIGURATION_MAX_AGE_MS: envalid.num({ default: 300000 }),
    AUTHORIZATION_MODE: envalid.str({ choices: ['off', 'observe', 'on'], default: 'off' }),
  },
  {
    reporter: ({ errors }) => {
      if (Object.keys(errors).length !== 0) {
        console.error(`Invalid env vars: ${util.inspect(errors)}`);
        process.exit(1);
      }
    },
  },
);
