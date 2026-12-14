import { initializePlatform } from '@abgov/adsp-service-sdk';
import { environment } from './environments/environment';
import { loadDirectory } from './adsp/directory';
import { createApp } from './app';
import { createRecordTenantAccess } from './audit';
import { createAuthenticate, jwksSigningKey } from './auth';
import { logger } from './logger';
import { platformOptions } from './platform';

async function start() {
  await loadDirectory(environment.DIRECTORY_URL);
  const { auditService } = await initializePlatform(platformOptions(environment), { logger });

  const authenticate = createAuthenticate({
    issuer: environment.KEYCLOAK_ISSUER,
    platformRoleClientId: environment.PLATFORM_ROLE_CLIENT_ID,
    getSigningKey: jwksSigningKey(environment.KEYCLOAK_ISSUER),
  });
  createApp(authenticate, createRecordTenantAccess(auditService)).listen(environment.PORT, () => {
    logger.info(`unified-workspace-service listening on port ${environment.PORT}`);
  });
}

start().catch((err) => {
  logger.error(`unified-workspace-service failed to start: ${err}`);
  process.exit(1);
});
