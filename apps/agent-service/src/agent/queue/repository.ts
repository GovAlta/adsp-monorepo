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

export interface ClaimOptions {
  /** Identifies the worker, so only it can renew or finish the job. */
  owner: string;
  leaseMs: number;
  /** Whether jobs waiting for quiet hours may start. */
  includeTonight: boolean;
  /** Jobs that may run at once across every worker. */
  maxRunning: number;
}

export interface HeartbeatResult {
  /** False once the worker no longer holds the job, so it must stop. */
  held: boolean;
  cancelRequested: boolean;
}

export interface JobPage {
  results: AgentJob[];
  next?: string;
}

/**
 * Where queued requests are kept. Every change that depends on a job's state is guarded, so a worker that lost its
 * lease, or a request racing a worker, cannot overwrite a newer state.
 */
export interface AgentJobRepository {
  /** Whether jobs survive a restart. */
  readonly durable: boolean;
  initialize(): Promise<void>;
  create(job: NewAgentJob): Promise<AgentJob>;
  get(id: string): Promise<AgentJob | null>;
  find(criteria: JobCriteria, top: number, after?: string): Promise<JobPage>;
  count(criteria: JobCriteria): Promise<JobCounts>;
  /** Running and queued jobs of every tenant, running first, then in the order they will run. */
  line(): Promise<AgentJob[]>;
  /** Applies the changes and returns the job, or null when the guard no longer holds. */
  update(id: string, changes: AgentJobChanges, guard?: JobChangeGuard): Promise<AgentJob | null>;
  /** Takes the next job that may start and leases it to the owner; null when none may start now. */
  claimNext(options: ClaimOptions): Promise<AgentJob | null>;
  /** Extends the owner's lease, saving progress when given. */
  heartbeat(id: string, owner: string, leaseMs: number, progress?: JobProgress): Promise<HeartbeatResult>;
  /**
   * Returns jobs whose worker stopped renewing its lease, such as after a crash, to the line; or marks them failed
   * after their last try, or cancelled when that was asked for. Returns the jobs it changed.
   */
  recoverExpired(): Promise<AgentJob[]>;
  /** Swaps a waiting job with its neighbour in line. */
  move(id: string, direction: 'up' | 'down'): Promise<boolean>;
  /** Removes finished jobs past their retention. */
  prune(): Promise<number>;
  getSettings(): Promise<Partial<QueueSettings> | null>;
  saveSettings(settings: QueueSettings, updatedBy: string): Promise<void>;
  getPreferences(tenantId: string, userId: string): Promise<UserPreferences>;
  savePreferences(tenantId: string, userId: string, preferences: UserPreferences): Promise<void>;
}

export const EMPTY_COUNTS: JobCounts = {
  queued: 0,
  running: 0,
  review: 0,
  done: 0,
  failed: 0,
  cancelled: 0,
};
