import * as dotenv from 'dotenv';
import * as envalid from 'envalid';
import * as util from 'util';

dotenv.config();

const MIN_SECRET_LENGTH = 16;

// Secrets protect the stored sessions, which hold the users' tokens, so an empty or trivial value is not acceptable.
const secret = envalid.makeValidator<string>((input) => {
  if (input.length < MIN_SECRET_LENGTH) {
    throw new Error(`must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  return input;
});

/**
 * Fail fast on invalid configuration; the gateway must not run with missing or weak secrets.
 * Only the names and reasons are reported; values are never logged.
 */
const failOnInvalid = (errors: Record<string, Error>) => {
  const reasons = Object.entries(errors).map(
    ([name, err]) => `${name}: ${err instanceof envalid.EnvMissingError ? 'is required' : err.message}`,
  );
  console.error(`Invalid env vars: ${util.inspect(reasons)}`);
  process.exit(1);
};

export const createEnvironment = (
  env: NodeJS.ProcessEnv,
  onInvalid: (errors: Record<string, Error>) => void = failOnInvalid,
) => {
  // Secrets have no defaults, so each deployment and local environment must provide its own.
  // Tests use fixed values so that they do not depend on the environment.
  const testSecret = (name: string) => (env.NODE_ENV === 'test' ? { default: `${name}-for-testing-only` } : {});

  return envalid.cleanEnv(
    env,
    {
      KEYCLOAK_ROOT_URL: envalid.str({ default: 'http://localhost:8080' }),
      DIRECTORY_URL: envalid.str({ default: 'http://localhost:3331' }),
      // The gateway's client in the core realm: its service account for the platform, and the client users sign in
      // with.
      CLIENT_ID: envalid.str({ default: 'urn:ads:platform:tenant-metrics-gateway' }),
      CLIENT_SECRET: envalid.str(testSecret('CLIENT_SECRET')),
      // Core realm identity provider to send users to, e.g. goa-ad, skipping the core realm's sign-in choices. Empty
      // shows the choices, for users whose core account comes from another identity provider.
      CORE_IDP_HINT: envalid.str({ default: '' }),
      // Public URL of the gateway. Users come back to <GATEWAY_URL>/gateway/callback after signing in.
      GATEWAY_URL: envalid.url({ default: 'http://localhost:3353' }),
      SESSION_SECRET: secret(testSecret('SESSION_SECRET')),
      STORE_SECRET: secret(testSecret('STORE_SECRET')),
      SECRET_SALT: secret(testSecret('SECRET_SALT')),
      // A session ends after this long without a request.
      SESSION_IDLE_SECONDS: envalid.num({ default: 1800 }),
      // Grants are checked again on the first request after this long, and expire after GRANT_TTL_SECONDS, so an
      // idle user's grants lapse. A removed role stops working within RECHECK_SECONDS for an active user.
      RECHECK_SECONDS: envalid.num({ default: 300 }),
      GRANT_TTL_SECONDS: envalid.num({ default: 600 }),
      // Tenant Grafana, reachable only through the gateway, and where /gateway/open lands in it.
      GRAFANA_URL: envalid.url({ default: 'http://localhost:3000' }),
      DASHBOARD_PATH: envalid.str({ default: '/d/adsp-tenant-usage-overview' }),
      // The gateway administers tenant Grafana's tenant teams and folders through the auth proxy as this org Admin
      // (CS-6055), and reconciles them every TENANT_RECONCILE_SECONDS; 0 turns the reconcile off.
      GRAFANA_ADMIN_LOGIN: envalid.str({ default: 'adsp:tenant-metrics-gateway' }),
      TENANT_RECONCILE_SECONDS: envalid.num({ default: 300 }),
      REDIS_HOST: envalid.str({ default: 'tenant-metrics-gateway-redis' }),
      REDIS_PORT: envalid.num({ default: 6379 }),
      REDIS_PASSWORD: envalid.str({ default: '' }),
      LOG_LEVEL: envalid.str({ default: 'debug' }),
      PORT: envalid.num({ default: 3353 }),
      TRUSTED_PROXY: envalid.str({ default: 'uniquelocal' }),
    },
    {
      reporter: ({ errors }) => {
        if (Object.keys(errors).length !== 0) {
          onInvalid(errors as unknown as Record<string, Error>);
        }
      },
    },
  );
};

export const environment = createEnvironment(process.env);

// Grants would lapse between checks for an active user otherwise.
if (environment.GRANT_TTL_SECONDS <= environment.RECHECK_SECONDS) {
  console.error('Invalid env vars: GRANT_TTL_SECONDS must be longer than RECHECK_SECONDS.');
  process.exit(1);
}
