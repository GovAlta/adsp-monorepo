import { environment } from './environments/environment';
import { createApp } from './app';

const app = createApp();

app.listen(environment.PORT, () => {
  console.log(`unified-workspace-service listening on port ${environment.PORT}`);
});

export default app;
