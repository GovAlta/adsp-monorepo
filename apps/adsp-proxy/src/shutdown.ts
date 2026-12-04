import type { Server } from 'http';
import type { Logger } from 'winston';

export interface ShutdownOptions {
  server: Server;
  setReady: (ready: boolean) => void;
  delayMs: number;
  drainMs: number;
  exit: (code: number) => void;
  logger: Pick<Logger, 'info' | 'warn'>;
}

export function createShutdown({
  server,
  setReady,
  delayMs,
  drainMs,
  exit,
  logger,
}: ShutdownOptions): () => Promise<void> {
  let stopping: Promise<void> | undefined;

  async function stop() {
    // Fail readiness first and keep serving while the router and Services stop sending new requests here.
    setReady(false);
    logger.info(`Shutting down: no longer ready, closing in ${delayMs} ms.`);
    await new Promise((resolve) => setTimeout(resolve, delayMs));

    const closed = new Promise<boolean>((resolve) => server.close(() => resolve(true)));
    // Keep-alive connections go idle as their last response ends; close them then instead of waiting for keepAliveTimeout.
    server.closeIdleConnections();
    const idleSweep = setInterval(() => server.closeIdleConnections(), 250);
    let drainTimer: NodeJS.Timeout;
    const drained = await Promise.race([
      closed,
      new Promise<boolean>((resolve) => (drainTimer = setTimeout(() => resolve(false), drainMs))),
    ]);
    clearTimeout(drainTimer);
    clearInterval(idleSweep);

    if (drained) {
      logger.info('Shut down after in-flight requests completed.');
      exit(0);
    } else {
      logger.warn(`Requests were still in flight after ${drainMs} ms; closing their connections.`);
      server.closeAllConnections();
      exit(1);
    }
  }

  return () => (stopping = stopping || stop());
}
