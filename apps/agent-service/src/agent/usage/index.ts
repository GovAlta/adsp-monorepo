import { instrumentJob } from '@abgov/adsp-service-sdk';
import * as schedule from 'node-schedule';
import { Pool } from 'pg';
import type { Logger } from 'winston';
import { environment } from '../../environments/environment';
import { MemoryUsageLedger, PostgresUsageLedger, type KeyUsageLimits, type UsageLedger } from './ledger';

export * from './access';
export * from './context';
export * from './ledger';
export * from './router';

const PRUNE_JOB_NAME = 'agent-model-usage-prune';

function schedulePrune(ledger: UsageLedger, logger: Logger): void {
  schedule.scheduledJobs[PRUNE_JOB_NAME]?.cancel();
  const prune = async () => {
    const removed = await ledger.prune(environment.AGENT_USAGE_RETENTION_DAYS);
    logger.info(
      `Removed ${removed} model key usage records older than ${environment.AGENT_USAGE_RETENTION_DAYS} days.`,
      {
        context: 'UsageLedger',
      },
    );
  };
  schedule.scheduleJob(
    PRUNE_JOB_NAME,
    environment.AGENT_USAGE_PRUNE_CRON,
    instrumentJob('usage-prune', prune, { logger }),
  );
}

/**
 * The ledger of the model key's usage: in the service's Postgres database when there is one, so pods share it and it
 * survives restarts, otherwise in memory. A database that can't be prepared falls back to memory, since agents work
 * without usage tracking.
 */
export async function createUsageLedger(logger: Logger): Promise<UsageLedger> {
  const limits: KeyUsageLimits = {
    perMinute: environment.AGENT_KEY_TOKEN_LIMIT_PER_MINUTE || environment.AGENT_TOKEN_LIMIT_PER_MINUTE,
    per5Minutes: environment.AGENT_KEY_TOKEN_LIMIT_PER_5_MINUTES || environment.AGENT_TOKEN_LIMIT_PER_5_MINUTES,
  };
  if (!environment.DB_HOST) {
    return new MemoryUsageLedger(limits);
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
    logger.warn(`Model key usage database connection failed: ${err.message}`, { context: 'UsageLedger' });
  });

  try {
    const ledger = new PostgresUsageLedger(pool, limits, logger);
    await ledger.initialize();
    schedulePrune(ledger, logger);
    return ledger;
  } catch (err) {
    logger.error(`Model key usage is kept in memory because its table could not be prepared: ${err}`, {
      context: 'UsageLedger',
    });
    await pool.end().catch((endErr) => {
      logger.warn(`Failed to close the model key usage database pool: ${endErr}`, { context: 'UsageLedger' });
    });
    return new MemoryUsageLedger(limits);
  }
}
