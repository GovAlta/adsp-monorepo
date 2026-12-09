import { environment } from './environments/environment';
import { loadDirectory } from './adsp/directory';
import { createApp } from './app';
import { createAuthenticate, jwksSigningKey } from './auth';
import { logger } from './logger';

async function start() {
  await loadDirectory(environment.DIRECTORY_URL);

  const authenticate = createAuthenticate({
    issuer: environment.KEYCLOAK_ISSUER,
    platformRoleClientId: environment.PLATFORM_ROLE_CLIENT_ID,
    getSigningKey: jwksSigningKey(environment.KEYCLOAK_ISSUER),
  });
  createApp(authenticate).listen(environment.PORT, () => {
    logger.info(`unified-workspace-service listening on port ${environment.PORT}`);
  });
}

start().catch((err) => {
  logger.error(`unified-workspace-service failed to start: ${err}`);
  process.exit(1);
});
