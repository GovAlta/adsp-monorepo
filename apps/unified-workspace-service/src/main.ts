import { environment } from './environments/environment';
import { loadDirectory } from './adsp/directory';
import { createApp } from './app';

async function start() {
  if (!environment.DIRECTORY_URL) {
    throw new Error('DIRECTORY_URL is required.');
  }
  await loadDirectory(environment.DIRECTORY_URL);

  createApp().listen(environment.PORT, () => {
    console.log(`unified-workspace-service listening on port ${environment.PORT}`);
  });
}

start().catch((err) => {
  console.error('unified-workspace-service failed to start', err);
  process.exit(1);
});
