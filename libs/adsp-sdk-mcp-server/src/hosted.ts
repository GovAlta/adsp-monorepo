import type { Server as HttpServer } from 'http';
import type { AddressInfo } from 'net';
import { HostedMcpServerConfig, readHostedConfig } from './config';
import { runtimeEnv } from './env';
import { createMcpHttpApp, createMcpHttpServer, McpHttpAppOptions } from './http';
import { createGracefulShutdown, createLifecycle } from './lifecycle';
import { createSignInStore } from './signIn/createSignInStore';
import { startMetricsFromEnv } from './metrics';

export interface StartMcpHttpServerOptions extends Omit<McpHttpAppOptions, 'config' | 'lifecycle' | 'signInStore'> {
  /** Defaults to `PORT`, then 3000. */
  port?: number;
  host?: string;
  env?: NodeJS.ProcessEnv;
  /** Defaults to `readHostedConfig(env)`. */
  config?: HostedMcpServerConfig;
  /** Where SIGTERM and SIGINT arrive; defaults to `process`. */
  signals?: NodeJS.EventEmitter;
  exit?: (code: number) => void;
}

export interface StartedMcpHttpServer {
  httpServer: HttpServer;
  port: number;
  /** Stops listening and releases the sign-in store. Without it a reconnecting client keeps the process alive. */
  close(): Promise<void>;
}

/** Runs the hosted HTTP server: metrics, the app, request deadlines, readiness and the graceful drain on signals. */
export async function startMcpHttpServer({
  port,
  host,
  env = runtimeEnv(),
  config = readHostedConfig(env),
  signals = process,
  exit = (code) => process.exit(code),
  ...serverOptions
}: StartMcpHttpServerOptions = {}): Promise<StartedMcpHttpServer> {
  // Started before the app so the docs index build, which the app triggers, is recorded.
  const metrics = await startMetricsFromEnv(env);
  const lifecycle = createLifecycle();
  // Started, not awaited: a Redis that is down must not hold up startup, because the knowledge tools need no store.
  const signInStore = createSignInStore(config.signInStore);
  signInStore.connect();
  const app = createMcpHttpApp({ ...serverOptions, config, lifecycle, signInStore: signInStore.store });
  const httpServer = createMcpHttpServer(app);

  await new Promise<void>((resolveListening) =>
    httpServer.listen(port ?? parseInt(env['PORT'] ?? '3000', 10), host, resolveListening),
  );
  const listeningPort = (httpServer.address() as AddressInfo).port;
  console.error(`[adsp-sdk-mcp-server] HTTP server listening on :${listeningPort}`);

  const shutdown = createGracefulShutdown({
    httpServer,
    lifecycle,
    delayMs: config.shutdownDelayMs,
    timeoutMs: config.shutdownTimeoutMs,
    flush: async () => {
      await signInStore.close();
      await metrics?.shutdown();
    },
    exit,
  });
  signals.on('SIGTERM', shutdown);
  signals.on('SIGINT', shutdown);

  return {
    httpServer,
    port: listeningPort,
    close: async () => {
      httpServer.closeAllConnections();
      await new Promise<void>((resolveClosed) => httpServer.close(() => resolveClosed()));
      await signInStore.close();
    },
  };
}
