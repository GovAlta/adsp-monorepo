import { decodeAfter, encodeNext } from '@core-services/core-common';
import type { Pool, PoolClient } from 'pg';
import { EMPTY_COUNTS, type AgentJobRepository, type ClaimOptions, type HeartbeatResult, type JobPage } from './repository';
import type {
  AgentJob,
  AgentJobChanges,
  JobChangeGuard,
  JobCounts,
  JobCriteria,
  JobProgress,
  JobStatus,
  NewAgentJob,
  QueueSettings,
  UserPreferences,
} from './types';

const CREATE_TABLES = `
CREATE TABLE IF NOT EXISTS agent_jobs (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL,
  tenant_name text,
  user_id text NOT NULL,
  user_name text NOT NULL,
  user_email text,
  user_roles jsonb NOT NULL DEFAULT '[]',
  agent_id text NOT NULL,
  thread_id text NOT NULL,
  title text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  target_name text,
  content jsonb NOT NULL,
  context jsonb NOT NULL DEFAULT '{}',
  timing text NOT NULL,
  status text NOT NULL,
  sort_key double precision NOT NULL,
  estimate_tokens integer NOT NULL DEFAULT 0,
  run_after timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL,
  lease_owner text,
  lease_expires_at timestamptz,
  cancel_requested boolean NOT NULL DEFAULT false,
  progress jsonb,
  checkpoint jsonb,
  draft jsonb,
  result jsonb,
  error text,
  tokens_used integer NOT NULL DEFAULT 0,
  notify_email boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_jobs_line_idx ON agent_jobs (sort_key) WHERE status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS agent_jobs_user_idx ON agent_jobs (tenant_id, user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_jobs_target_idx ON agent_jobs (tenant_id, target_id);
CREATE INDEX IF NOT EXISTS agent_jobs_thread_idx ON agent_jobs (thread_id);
CREATE INDEX IF NOT EXISTS agent_jobs_expires_idx ON agent_jobs (expires_at);
CREATE TABLE IF NOT EXISTS agent_queue_settings (
  id text PRIMARY KEY,
  settings jsonb NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agent_user_preferences (
  tenant_id text NOT NULL,
  user_id text NOT NULL,
  email_on_finish boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);`;

// Any constant shared by every pod; it serializes claims so no more than maxRunning jobs start.
const CLAIM_LOCK_KEY = 735_412_901;
const SETTINGS_ID = 'default';

type Row = Record<string, unknown>;

const JSON_COLUMNS = new Set(['progress', 'checkpoint', 'draft', 'result']);
const CHANGE_COLUMNS: Record<keyof AgentJobChanges, string> = {
  status: 'status',
  timing: 'timing',
  sortKey: 'sort_key',
  runAfter: 'run_after',
  attempts: 'attempts',
  leaseOwner: 'lease_owner',
  leaseExpiresAt: 'lease_expires_at',
  cancelRequested: 'cancel_requested',
  progress: 'progress',
  checkpoint: 'checkpoint',
  draft: 'draft',
  result: 'result',
  error: 'error',
  tokensUsed: 'tokens_used',
  startedAt: 'started_at',
  finishedAt: 'finished_at',
};

function dateOf(value: unknown): Date | undefined {
  return value ? new Date(value as string) : undefined;
}

function toJob(row: Row): AgentJob {
  return {
    id: row.id as string,
    tenantId: row.tenant_id as string,
    tenantName: (row.tenant_name as string) ?? undefined,
    user: {
      id: row.user_id as string,
      name: row.user_name as string,
      email: (row.user_email as string) ?? undefined,
      roles: (row.user_roles as string[]) ?? [],
    },
    agentId: row.agent_id as string,
    threadId: row.thread_id as string,
    title: row.title as string,
    target: {
      type: row.target_type as AgentJob['target']['type'],
      id: row.target_id as string,
      name: (row.target_name as string) ?? undefined,
    },
    content: (row.content as unknown[]) ?? [],
    context: (row.context as Record<string, unknown>) ?? {},
    timing: row.timing as AgentJob['timing'],
    status: row.status as JobStatus,
    sortKey: Number(row.sort_key),
    estimateTokens: Number(row.estimate_tokens ?? 0),
    runAfter: dateOf(row.run_after),
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 1),
    leaseOwner: (row.lease_owner as string) ?? undefined,
    leaseExpiresAt: dateOf(row.lease_expires_at),
    cancelRequested: row.cancel_requested === true,
    progress: (row.progress as AgentJob['progress']) ?? undefined,
    checkpoint: (row.checkpoint as AgentJob['checkpoint']) ?? undefined,
    draft: (row.draft as AgentJob['draft']) ?? undefined,
    result: (row.result as AgentJob['result']) ?? undefined,
    error: (row.error as string) ?? undefined,
    tokensUsed: Number(row.tokens_used ?? 0),
    notifyEmail: row.notify_email === true,
    createdAt: dateOf(row.created_at),
    updatedAt: dateOf(row.updated_at),
    startedAt: dateOf(row.started_at),
    finishedAt: dateOf(row.finished_at),
    expiresAt: dateOf(row.expires_at),
  };
}

function jsonOf(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value);
}

/** WHERE clauses for the criteria, numbering parameters after the given offset. */
function whereOf(criteria: JobCriteria, params: unknown[]): string {
  const clauses = ['tenant_id = $' + params.push(criteria.tenantId)];
  if (criteria.userId) {
    clauses.push('user_id = $' + params.push(criteria.userId));
  }
  if (criteria.threadId) {
    clauses.push('thread_id = $' + params.push(criteria.threadId));
  }
  if (criteria.agentId) {
    clauses.push('agent_id = $' + params.push(criteria.agentId));
  }
  if (criteria.targetId) {
    clauses.push('target_id = $' + params.push(criteria.targetId));
  }
  if (criteria.statuses?.length) {
    clauses.push('status = ANY($' + params.push(criteria.statuses) + ')');
  }
  return clauses.join(' AND ');
}

/** Keeps queued requests in the service's Postgres database, so they survive restarts and every pod shares them. */
export class PostgresAgentJobRepository implements AgentJobRepository {
  readonly durable = true;

  constructor(private readonly pool: Pick<Pool, 'query' | 'connect'>) {}

  async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLES);
  }

  async create(job: NewAgentJob): Promise<AgentJob> {
    const { rows } = await this.pool.query<Row>(
      `INSERT INTO agent_jobs (id, tenant_id, tenant_name, user_id, user_name, user_email, user_roles, agent_id,
        thread_id, title, target_type, target_id, target_name, content, context, timing, status, sort_key,
        estimate_tokens, max_attempts, draft, notify_email, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16, 'queued',
        extract(epoch FROM clock_timestamp()) * 1000, $17, $18, $19::jsonb, $20, $21)
      RETURNING *`,
      [
        job.id,
        job.tenantId,
        job.tenantName ?? null,
        job.user.id,
        job.user.name,
        job.user.email ?? null,
        JSON.stringify(job.user.roles ?? []),
        job.agentId,
        job.threadId,
        job.title,
        job.target.type,
        job.target.id,
        job.target.name ?? null,
        JSON.stringify(job.content ?? []),
        JSON.stringify(job.context ?? {}),
        job.timing,
        job.estimateTokens,
        job.maxAttempts,
        jsonOf(job.draft),
        job.notifyEmail,
        job.expiresAt,
      ],
    );
    return toJob(rows[0]);
  }

  async get(id: string): Promise<AgentJob | null> {
    const { rows } = await this.pool.query<Row>('SELECT * FROM agent_jobs WHERE id = $1', [id]);
    return rows[0] ? toJob(rows[0]) : null;
  }

  async find(criteria: JobCriteria, top: number, after?: string): Promise<JobPage> {
    const skip = decodeAfter(after);
    const params: unknown[] = [];
    const where = whereOf(criteria, params);
    const { rows } = await this.pool.query<Row>(
      `SELECT * FROM agent_jobs WHERE ${where} ORDER BY created_at DESC, sort_key DESC LIMIT $${params.push(top)} OFFSET $${params.push(skip)}`,
      params,
    );
    return { results: rows.map(toJob), next: encodeNext(rows.length, top, skip) };
  }

  async count(criteria: JobCriteria): Promise<JobCounts> {
    const params: unknown[] = [];
    const where = whereOf({ ...criteria, statuses: undefined }, params);
    const { rows } = await this.pool.query<Row>(
      `SELECT status, count(*) AS count FROM agent_jobs WHERE ${where} GROUP BY status`,
      params,
    );
    return rows.reduce<JobCounts>(
      (counts, row) => ({ ...counts, [row.status as JobStatus]: Number(row.count) }),
      { ...EMPTY_COUNTS },
    );
  }

  async line(): Promise<AgentJob[]> {
    const { rows } = await this.pool.query<Row>(
      `SELECT * FROM agent_jobs WHERE status IN ('queued', 'running')
       ORDER BY (status = 'running') DESC, sort_key, created_at`,
    );
    return rows.map(toJob);
  }

  async update(id: string, changes: AgentJobChanges, guard: JobChangeGuard = {}): Promise<AgentJob | null> {
    const params: unknown[] = [id];
    const sets = ['updated_at = now()'];
    for (const [key, value] of Object.entries(changes)) {
      const column = CHANGE_COLUMNS[key as keyof AgentJobChanges];
      if (!column || value === undefined) {
        continue;
      }
      sets.push(
        JSON_COLUMNS.has(column)
          ? `${column} = $${params.push(jsonOf(value))}::jsonb`
          : `${column} = $${params.push(value)}`,
      );
    }

    const conditions = ['id = $1'];
    if (guard.statuses?.length) {
      conditions.push(`status = ANY($${params.push(guard.statuses)})`);
    }
    if (guard.leaseOwner) {
      conditions.push(`lease_owner = $${params.push(guard.leaseOwner)}`);
    }

    const { rows } = await this.pool.query<Row>(
      `UPDATE agent_jobs SET ${sets.join(', ')} WHERE ${conditions.join(' AND ')} RETURNING *`,
      params,
    );
    return rows[0] ? toJob(rows[0]) : null;
  }

  async claimNext({ owner, leaseMs, includeTonight, maxRunning }: ClaimOptions): Promise<AgentJob | null> {
    return this.inTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [CLAIM_LOCK_KEY]);
      const { rows: running } = await client.query<Row>(
        `SELECT count(*) AS count FROM agent_jobs WHERE status = 'running'`,
      );
      if (Number(running[0]?.count ?? 0) >= maxRunning) {
        return null;
      }

      const { rows } = await client.query<Row>(
        `UPDATE agent_jobs SET status = 'running', lease_owner = $1,
          lease_expires_at = now() + $2 * interval '1 millisecond', attempts = attempts + 1,
          started_at = coalesce(started_at, now()), error = NULL, updated_at = now()
        WHERE id = (
          SELECT id FROM agent_jobs
          WHERE status = 'queued' AND NOT cancel_requested AND run_after <= now() AND ($3 OR timing = 'soon')
          ORDER BY sort_key, created_at
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING *`,
        [owner, leaseMs, includeTonight],
      );
      return rows[0] ? toJob(rows[0]) : null;
    });
  }

  async heartbeat(id: string, owner: string, leaseMs: number, progress?: JobProgress): Promise<HeartbeatResult> {
    const { rows } = await this.pool.query<Row>(
      `UPDATE agent_jobs SET lease_expires_at = now() + $3 * interval '1 millisecond',
        progress = coalesce($4::jsonb, progress), updated_at = now()
      WHERE id = $1 AND lease_owner = $2 AND status = 'running'
      RETURNING cancel_requested`,
      [id, owner, leaseMs, jsonOf(progress)],
    );
    return rows[0] ? { held: true, cancelRequested: rows[0].cancel_requested === true } : { held: false, cancelRequested: false };
  }

  async recoverExpired(): Promise<AgentJob[]> {
    const { rows } = await this.pool.query<Row>(
      `UPDATE agent_jobs SET
        status = CASE WHEN cancel_requested THEN 'cancelled' WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
        error = CASE WHEN NOT cancel_requested AND attempts >= max_attempts
          THEN 'It stopped unexpectedly each time it ran, so it was not tried again.' ELSE error END,
        finished_at = CASE WHEN cancel_requested OR attempts >= max_attempts THEN now() ELSE NULL END,
        lease_owner = NULL, lease_expires_at = NULL, run_after = now(), updated_at = now()
      WHERE status = 'running' AND lease_expires_at < now()
      RETURNING *`,
    );
    return rows.map(toJob);
  }

  async move(id: string, direction: 'up' | 'down'): Promise<boolean> {
    return this.inTransaction(async (client) => {
      const { rows } = await client.query<Row>(
        `SELECT id, sort_key FROM agent_jobs WHERE status = 'queued' ORDER BY sort_key, created_at FOR UPDATE`,
      );
      const index = rows.findIndex((row) => row.id === id);
      const neighbour = rows[direction === 'up' ? index - 1 : index + 1];
      if (index < 0 || !neighbour) {
        return false;
      }

      await client.query('UPDATE agent_jobs SET sort_key = $2, updated_at = now() WHERE id = $1', [
        id,
        neighbour.sort_key,
      ]);
      await client.query('UPDATE agent_jobs SET sort_key = $2, updated_at = now() WHERE id = $1', [
        neighbour.id,
        rows[index].sort_key,
      ]);
      return true;
    });
  }

  async prune(): Promise<number> {
    const result = await this.pool.query(
      `DELETE FROM agent_jobs WHERE expires_at < now() AND status NOT IN ('queued', 'running')`,
    );
    return result.rowCount ?? 0;
  }

  async getSettings(): Promise<Partial<QueueSettings> | null> {
    const { rows } = await this.pool.query<Row>('SELECT settings FROM agent_queue_settings WHERE id = $1', [
      SETTINGS_ID,
    ]);
    return (rows[0]?.settings as Partial<QueueSettings>) ?? null;
  }

  async saveSettings(settings: QueueSettings, updatedBy: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO agent_queue_settings (id, settings, updated_by, updated_at) VALUES ($1, $2::jsonb, $3, now())
      ON CONFLICT (id) DO UPDATE SET settings = excluded.settings, updated_by = excluded.updated_by, updated_at = now()`,
      [SETTINGS_ID, JSON.stringify(settings), updatedBy],
    );
  }

  async getPreferences(tenantId: string, userId: string): Promise<UserPreferences> {
    const { rows } = await this.pool.query<Row>(
      'SELECT email_on_finish FROM agent_user_preferences WHERE tenant_id = $1 AND user_id = $2',
      [tenantId, userId],
    );
    return { emailOnFinish: rows[0]?.email_on_finish === true };
  }

  async savePreferences(tenantId: string, userId: string, { emailOnFinish }: UserPreferences): Promise<void> {
    await this.pool.query(
      `INSERT INTO agent_user_preferences (tenant_id, user_id, email_on_finish, updated_at) VALUES ($1, $2, $3, now())
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET email_on_finish = excluded.email_on_finish, updated_at = now()`,
      [tenantId, userId, emailOnFinish],
    );
  }

  private async inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
