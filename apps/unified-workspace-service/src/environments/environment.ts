import * as envalid from 'envalid';
import * as util from 'util';

const MIN_SECRET_LENGTH = 16;

const secret = envalid.makeValidator<string>((input) => {
  if (input.length < MIN_SECRET_LENGTH) {
    throw new Error(`must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  return input;
});

// Only the names and reasons are reported; values are never logged.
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
  const testValue = (name: string) => (env.NODE_ENV === 'test' ? { default: `${name}-for-testing-only` } : {});

  return envalid.cleanEnv(
    env,
    {
      LOG_LEVEL: envalid.str({ default: 'info' }),
      PORT: envalid.port({ default: 3000 }),
      DIRECTORY_URL: envalid.url(testValue('DIRECTORY_URL')),
      KEYCLOAK_ISSUER: envalid.url(testValue('KEYCLOAK_ISSUER')),
      KEYCLOAK_ROOT_URL: envalid.url(testValue('KEYCLOAK_ROOT_URL')),
      KEYCLOAK_SERVICE_CLIENT_ID: envalid.str({ default: 'urn:ads:platform:unified-workspace-service' }),
      KEYCLOAK_SERVICE_CLIENT_SECRET: secret(testValue('KEYCLOAK_SERVICE_CLIENT_SECRET')),
      // The Keycloak client whose roles grant the workspace's platform roles where RoleBindings can't be read.
      PLATFORM_ROLE_CLIENT_ID: envalid.str({ default: 'urn:ads:platform:unified-workspace-app' }),
      // Local runs share dev's service account; registering would replace dev's action catalog.
      REGISTER_AUDIT_ACTIONS: envalid.bool({ default: true }),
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
