import { decodeAfter, encodeNext } from '@core-services/core-common';
import { EMPTY_COUNTS, type AgentJobRepository, type ClaimOptions, type HeartbeatResult, type JobPage } from './repository';
import type {
  AgentJob,
  AgentJobChanges,
  JobChangeGuard,
  JobCounts,
  JobCriteria,
  JobProgress,
  NewAgentJob,
  QueueSettings,
  UserPreferences,
} from './types';

function matches(job: AgentJob, criteria: JobCriteria): boolean {
  return (
    job.tenantId === criteria.tenantId &&
    (!criteria.userId || job.user.id === criteria.userId) &&
    (!criteria.threadId || job.threadId === criteria.threadId) &&
    (!criteria.agentId || job.agentId === criteria.agentId) &&
    (!criteria.targetId || job.target.id === criteria.targetId) &&
    (!criteria.statuses?.length || criteria.statuses.includes(job.status))
  );
}

function byLine(first: AgentJob, second: AgentJob): number {
  const running = Number(second.status === 'running') - Number(first.status === 'running');
  return running || first.sortKey - second.sortKey || first.createdAt.getTime() - second.createdAt.getTime();
}

const clone = (job: AgentJob): AgentJob => structuredClone(job);

/**
 * Keeps queued requests in memory, for tests and for running locally without a database. Jobs are lost when the
 * process stops.
 */
export class MemoryAgentJobRepository implements AgentJobRepository {
  readonly durable = false;
  private readonly jobs = new Map<string, AgentJob>();
  private settings: Partial<QueueSettings> | null = null;
  private readonly preferences = new Map<string, UserPreferences>();
  private lastSortKey = 0;

  constructor(private readonly now: () => number = Date.now) {}

  async initialize(): Promise<void> {
    return undefined;
  }

  async create(job: NewAgentJob): Promise<AgentJob> {
    const at = new Date(this.now());
    // Strictly increasing, so jobs created in the same millisecond keep their order.
    this.lastSortKey = Math.max(this.lastSortKey + 1, at.getTime());
    const created: AgentJob = {
      ...job,
      status: 'queued',
      sortKey: this.lastSortKey,
      runAfter: at,
      attempts: 0,
      cancelRequested: false,
      tokensUsed: 0,
      createdAt: at,
      updatedAt: at,
    };
    this.jobs.set(job.id, clone(created));
    return clone(created);
  }

  async get(id: string): Promise<AgentJob | null> {
    const job = this.jobs.get(id);
    return job ? clone(job) : null;
  }

  async find(criteria: JobCriteria, top: number, after?: string): Promise<JobPage> {
    const skip = decodeAfter(after);
    const results = [...this.jobs.values()]
      .filter((job) => matches(job, criteria))
      .sort(
        (first, second) =>
          second.createdAt.getTime() - first.createdAt.getTime() || second.sortKey - first.sortKey,
      )
      .slice(skip, skip + top)
      .map(clone);
    return { results, next: encodeNext(results.length, top, skip) };
  }

  async count(criteria: JobCriteria): Promise<JobCounts> {
    return [...this.jobs.values()]
      .filter((job) => matches(job, { ...criteria, statuses: undefined }))
      .reduce<JobCounts>((counts, job) => ({ ...counts, [job.status]: counts[job.status] + 1 }), { ...EMPTY_COUNTS });
  }

  async line(): Promise<AgentJob[]> {
    return [...this.jobs.values()]
      .filter((job) => job.status === 'queued' || job.status === 'running')
      .sort(byLine)
      .map(clone);
  }

  async update(id: string, changes: AgentJobChanges, guard: JobChangeGuard = {}): Promise<AgentJob | null> {
    const job = this.jobs.get(id);
    if (
      !job ||
      (guard.statuses?.length && !guard.statuses.includes(job.status)) ||
      (guard.leaseOwner && job.leaseOwner !== guard.leaseOwner)
    ) {
      return null;
    }

    for (const [key, value] of Object.entries(changes)) {
      if (value !== undefined) {
        (job as unknown as Record<string, unknown>)[key] = value === null ? undefined : structuredClone(value);
      }
    }
    job.updatedAt = new Date(this.now());
    return clone(job);
  }

  async claimNext({ owner, leaseMs, includeTonight, maxRunning }: ClaimOptions): Promise<AgentJob | null> {
    const jobs = [...this.jobs.values()];
    if (jobs.filter((job) => job.status === 'running').length >= maxRunning) {
      return null;
    }

    const now = this.now();
    const next = jobs
      .filter(
        (job) =>
          job.status === 'queued' &&
          !job.cancelRequested &&
          job.runAfter.getTime() <= now &&
          (includeTonight || job.timing === 'soon'),
      )
      .sort(byLine)[0];
    if (!next) {
      return null;
    }

    Object.assign(next, {
      status: 'running',
      leaseOwner: owner,
      leaseExpiresAt: new Date(now + leaseMs),
      attempts: next.attempts + 1,
      startedAt: next.startedAt ?? new Date(now),
      error: undefined,
      updatedAt: new Date(now),
    });
    return clone(next);
  }

  async heartbeat(id: string, owner: string, leaseMs: number, progress?: JobProgress): Promise<HeartbeatResult> {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'running' || job.leaseOwner !== owner) {
      return { held: false, cancelRequested: false };
    }
    job.leaseExpiresAt = new Date(this.now() + leaseMs);
    job.progress = progress ? structuredClone(progress) : job.progress;
    job.updatedAt = new Date(this.now());
    return { held: true, cancelRequested: job.cancelRequested };
  }

  async recoverExpired(): Promise<AgentJob[]> {
    const now = this.now();
    const recovered: AgentJob[] = [];
    for (const job of this.jobs.values()) {
      if (job.status !== 'running' || !job.leaseExpiresAt || job.leaseExpiresAt.getTime() >= now) {
        continue;
      }

      const exhausted = !job.cancelRequested && job.attempts >= job.maxAttempts;
      job.status = job.cancelRequested ? 'cancelled' : exhausted ? 'failed' : 'queued';
      job.error = exhausted ? 'It stopped unexpectedly each time it ran, so it was not tried again.' : job.error;
      job.finishedAt = job.status === 'queued' ? undefined : new Date(now);
      job.leaseOwner = undefined;
      job.leaseExpiresAt = undefined;
      job.runAfter = new Date(now);
      job.updatedAt = new Date(now);
      recovered.push(clone(job));
    }
    return recovered;
  }

  async move(id: string, direction: 'up' | 'down'): Promise<boolean> {
    const queued = [...this.jobs.values()].filter((job) => job.status === 'queued').sort(byLine);
    const index = queued.findIndex((job) => job.id === id);
    const neighbour = queued[direction === 'up' ? index - 1 : index + 1];
    if (index < 0 || !neighbour) {
      return false;
    }
    [queued[index].sortKey, neighbour.sortKey] = [neighbour.sortKey, queued[index].sortKey];
    return true;
  }

  async prune(): Promise<number> {
    const now = this.now();
    let removed = 0;
    for (const [id, job] of this.jobs) {
      if (job.expiresAt.getTime() < now && job.status !== 'queued' && job.status !== 'running') {
        this.jobs.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  async getSettings(): Promise<Partial<QueueSettings> | null> {
    return this.settings ? structuredClone(this.settings) : null;
  }

  async saveSettings(settings: QueueSettings): Promise<void> {
    this.settings = structuredClone(settings);
  }

  async getPreferences(tenantId: string, userId: string): Promise<UserPreferences> {
    return this.preferences.get(`${tenantId}:${userId}`) ?? { emailOnFinish: false };
  }

  async savePreferences(tenantId: string, userId: string, preferences: UserPreferences): Promise<void> {
    this.preferences.set(`${tenantId}:${userId}`, { ...preferences });
  }
}
