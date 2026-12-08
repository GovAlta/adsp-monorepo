import { environment } from './environments/environment';
import { loadDirectory } from './adsp/directory';
import { createApp } from './app';
import { logger } from './logger';

async function start() {
  await loadDirectory(environment.DIRECTORY_URL);

  createApp().listen(environment.PORT, () => {
    logger.info(`unified-workspace-service listening on port ${environment.PORT}`);
  });
}

start().catch((err) => {
  logger.error(`unified-workspace-service failed to start: ${err}`);
  process.exit(1);
});
