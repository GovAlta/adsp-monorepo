import type { AdspId, EventService, ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import { Pool } from 'pg';
import type { Logger } from 'winston';
import { environment } from '../../environments/environment';
import { createFileServiceClient } from '../clients';
import type { AgentBroker } from '../model/broker';
import type { UsageLedger } from '../usage/ledger';
import { MemoryAgentJobRepository } from './memory';
import { SocketJobNotifier } from './notifier';
import { BackgroundPacer, setBackgroundPacer } from './pacer';
import { PostgresAgentJobRepository } from './postgres';
import type { AgentJobRepository } from './repository';
import { AgentJobRunner } from './runner';
import { AgentQueueService } from './service';
import { createAttachmentReader } from './attachments';
import type { AttachmentReader } from './sizeCheck';
import { createTemplateStore } from './templates';
import { AgentJobWorker } from './worker';

export * from './jobContext';
export * from './notifications';
export * from './notifier';
export * from './router';
export * from './service';
export * from './sizeCheck';
export * from './target';
export * from './types';
export * from './views';

export interface AgentQueue {
  service: AgentQueueService;
  worker: AgentJobWorker;
  notifier: SocketJobNotifier;
  createAttachmentReader: (agentId: string) => AttachmentReader;
}

interface AgentQueueProps {
  logger: Logger;
  directory: ServiceDirectory;
  tokenProvider: TokenProvider;
  eventService?: EventService;
  ledger: UsageLedger;
  getBroker(tenantId: AdspId, agentId: string): Promise<AgentBroker | undefined>;
}

async function createRepository(logger: Logger): Promise<AgentJobRepository> {
  if (!environment.DB_HOST) {
    logger.warn('AI requests are queued in memory because there is no database; queued requests are lost on restart.', {
      context: 'AgentQueue',
    });
    return new MemoryAgentJobRepository();
  }

  const pool = new Pool({
    host: environment.DB_HOST,
    port: environment.DB_PORT,
    database: environment.DB_NAME,
    user: environment.DB_USER,
    password: environment.DB_PASSWORD,
    ssl: environment.DB_TLS,
    max: 5,
  });
  pool.on('error', (err) => {
    logger.warn(`AI request queue database connection failed: ${err.message}`, { context: 'AgentQueue' });
  });
  return new PostgresAgentJobRepository(pool);
}

/**
 * Sets up the queue of big AI requests and the worker that runs them in the background. Returns undefined when the
 * queue is turned off or its database can't be prepared; agents then answer every request live, as before.
 */
export async function createAgentQueue({
  logger,
  directory,
  tokenProvider,
  eventService,
  ledger,
  getBroker,
}: AgentQueueProps): Promise<AgentQueue | undefined> {
  if (!environment.AGENT_QUEUE_ENABLED) {
    return undefined;
  }

  try {
    const repository = await createRepository(logger);
    const templates = createTemplateStore({ directory, tokenProvider });
    const notifier = new SocketJobNotifier(logger, eventService);
    const service = new AgentQueueService({ repository, templates, notifier, ledger, logger });
    await service.initialize();

    const pacer = new BackgroundPacer({
      ledger,
      getSettings: () => service.getSettings(),
      timeZone: environment.AGENT_QUEUE_TIME_ZONE,
    });
    setBackgroundPacer(pacer);

    const runner = new AgentJobRunner({ logger, tokenProvider, templates, getBroker });
    const worker = new AgentJobWorker({
      repository,
      runner,
      service,
      pacer,
      logger,
      pollMs: environment.AGENT_QUEUE_POLL_MS,
      leaseMs: environment.AGENT_QUEUE_LEASE_MS,
      heartbeatMs: environment.AGENT_QUEUE_HEARTBEAT_MS,
      maxRunning: environment.AGENT_QUEUE_MAX_RUNNING,
    });

    const fileServiceClient = createFileServiceClient({ logger, directory, tokenProvider });
    return {
      service,
      worker,
      notifier,
      createAttachmentReader: (agentId) => createAttachmentReader(logger, fileServiceClient, agentId),
    };
  } catch (err) {
    logger.error(`The AI request queue is off because it could not be set up: ${err}`, { context: 'AgentQueue' });
    return undefined;
  }
}
export * from './socket';
