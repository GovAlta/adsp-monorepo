import { hostname } from 'os';
import { setTimeout as delay } from 'timers/promises';
import { v4 as uuid } from 'uuid';
import type { Logger } from 'winston';
import type { BackgroundPacer } from './pacer';
import type { AgentJobRepository } from './repository';
import type { AgentJobRunner, JobOutcome } from './runner';
import type { AgentQueueService } from './service';
import type { AgentJob, AgentJobChanges, FormBuildCheckpoint, JobProgress } from './types';

interface WorkerProps {
  repository: AgentJobRepository;
  runner: Pick<AgentJobRunner, 'run'>;
  service: Pick<AgentQueueService, 'getSettings' | 'refreshSettings' | 'isQuietNow' | 'publish' | 'prune'>;
  pacer: Pick<BackgroundPacer, 'hasRoom'>;
  logger: Logger;
  pollMs: number;
  leaseMs: number;
  heartbeatMs: number;
  maxRunning: number;
  now?: () => number;
}

type StopReason = 'cancel' | 'shutdown' | 'lease';

interface ActiveRun {
  job: AgentJob;
  controller: AbortController;
  reason?: StopReason;
  done: Promise<void>;
}

const SETTINGS_REFRESH_MS = 30_000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
const PROGRESS_FLUSH_MS = 3000;
const SAVE_ATTEMPTS = 3;

/**
 * Takes queued jobs one at a time when the model key has spare room, and runs them. Every state lives in the
 * database: a job holds a lease the worker renews while it runs, so if the process crashes the lease lapses and the
 * next poll, here or on another pod, puts the job back in line. A form build saves its progress as it goes and
 * continues where it stopped; PDF and email jobs start their draft again. On shutdown, running jobs go straight back
 * in line without using up a try.
 */
export class AgentJobWorker {
  /** Identifies this process's hold on a job. */
  readonly owner = `${hostname()}:${process.pid}:${uuid().slice(0, 8)}`;
  private readonly active = new Map<string, ActiveRun>();
  private readonly now: () => number;
  private timer?: NodeJS.Timeout;
  private stopping = false;
  private ticking = false;
  private lastSettingsRefresh = 0;
  private lastPrune = 0;

  constructor(private readonly props: WorkerProps) {
    this.now = props.now ?? Date.now;
  }

  start(): void {
    this.props.logger.info(`Request queue worker ${this.owner} started.`, { context: 'AgentJobWorker' });
    this.schedule(0);
  }

  /** Stops taking jobs and puts running ones back in line, so the next pod or start continues them. */
  async stop(timeoutMs = 10_000): Promise<void> {
    this.stopping = true;
    clearTimeout(this.timer);
    const runs = [...this.active.values()];
    for (const run of runs) {
      this.abort(run, 'shutdown');
    }
    await Promise.race([Promise.all(runs.map((run) => run.done)), delay(timeoutMs, undefined, { ref: false })]);
  }

  private schedule(ms: number): void {
    if (this.stopping) {
      return;
    }
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.schedule(this.props.pollMs));
    }, ms);
    this.timer.unref?.();
  }

  /** One poll: recover jobs whose worker stopped, then start the next job if one may start now. */
  async tick(): Promise<AgentJob | undefined> {
    if (this.ticking || this.stopping) {
      return undefined;
    }
    this.ticking = true;
    try {
      await this.housekeeping();
      for (const job of await this.props.repository.recoverExpired()) {
        this.props.logger.warn(`AI request ${job.id} lost its worker and is now ${job.status}.`, {
          context: 'AgentJobWorker',
          tenant: job.tenantId,
        });
        await this.props.service.publish(job);
      }

      const settings = this.props.service.getSettings();
      if (settings.paused || this.active.size >= this.props.maxRunning || !(await this.props.pacer.hasRoom())) {
        return undefined;
      }

      const job = await this.props.repository.claimNext({
        owner: this.owner,
        leaseMs: this.props.leaseMs,
        includeTonight: this.props.service.isQuietNow(),
        maxRunning: this.props.maxRunning,
      });
      if (job) {
        this.execute(job);
      }
      return job ?? undefined;
    } catch (err) {
      this.props.logger.warn(`Request queue poll failed: ${errorText(err)}`, { context: 'AgentJobWorker' });
      return undefined;
    } finally {
      this.ticking = false;
    }
  }

  /** Runs the job to an outcome; resolves once that outcome is recorded. Exposed so tests can wait on a run. */
  execute(job: AgentJob): ActiveRun {
    const controller = new AbortController();
    const run = { job, controller } as ActiveRun;
    run.done = this.runJob(run).finally(() => this.active.delete(job.id));
    this.active.set(job.id, run);
    return run;
  }

  private async runJob(run: ActiveRun): Promise<void> {
    const { job } = run;
    const { repository, runner, service, logger } = this.props;
    logger.info(`Starting AI request ${job.id} (try ${job.attempts} of ${job.maxAttempts}).`, {
      context: 'AgentJobWorker',
      tenant: job.tenantId,
      agent: job.agentId,
    });
    await service.publish(job).catch(() => undefined);

    let progress: JobProgress | undefined;
    let progressDirty = false;
    const flushProgress = async () => {
      if (!progressDirty || !progress) {
        return;
      }
      progressDirty = false;
      const updated = await repository
        .update(job.id, { progress }, { leaseOwner: this.owner, statuses: ['running'] })
        .catch(() => undefined);
      if (updated) {
        await service.publish(updated).catch(() => undefined);
      }
    };

    const heartbeat = setInterval(() => {
      void repository
        .heartbeat(job.id, this.owner, this.props.leaseMs)
        .then(({ held, cancelRequested }) => {
          if (!held) {
            this.abort(run, 'lease');
          } else if (cancelRequested) {
            this.abort(run, 'cancel');
          }
        })
        // A database that can't be reached is retried at the next beat; the lease lasts several beats.
        .catch((err) => logger.warn(`Heartbeat for AI request ${job.id} failed: ${errorText(err)}`));
    }, this.props.heartbeatMs);
    const flusher = setInterval(() => void flushProgress(), PROGRESS_FLUSH_MS);
    heartbeat.unref?.();
    flusher.unref?.();

    let outcome: JobOutcome;
    try {
      outcome = await runner.run({
        job,
        signal: run.controller.signal,
        reportProgress: (next) => {
          progress = next;
          progressDirty = true;
        },
        saveCheckpoint: async (checkpoint: FormBuildCheckpoint) => {
          const saved = await repository.update(
            job.id,
            { checkpoint },
            { leaseOwner: this.owner, statuses: ['running'] },
          );
          if (!saved) {
            this.abort(run, 'lease');
            throw new Error('The request was taken over or stopped.');
          }
        },
      });
    } catch (err) {
      outcome = { status: 'retry', runAfter: new Date(this.now()), error: errorText(err), countAttempt: true, tokensUsed: 0 };
    } finally {
      clearInterval(heartbeat);
      clearInterval(flusher);
    }

    await this.record(run, outcome, progress);
  }

  private async record(run: ActiveRun, outcome: JobOutcome, progress?: JobProgress): Promise<void> {
    const { job } = run;
    const now = new Date(this.now());
    const released: AgentJobChanges = { leaseOwner: null, leaseExpiresAt: null };
    const tokensUsed = job.tokensUsed + outcome.tokensUsed;
    let changes: AgentJobChanges;

    switch (outcome.status) {
      case 'review':
      case 'done':
        changes = {
          ...released,
          status: outcome.status,
          result: outcome.result,
          draft: outcome.draft,
          progress: outcome.progress ?? progress,
          tokensUsed,
          error: null,
          finishedAt: now,
        };
        break;
      case 'failed':
        changes = { ...released, status: 'failed', error: outcome.error, tokensUsed, finishedAt: now };
        break;
      case 'retry': {
        const lastTry = outcome.countAttempt && job.attempts >= job.maxAttempts;
        changes = lastTry
          ? { ...released, status: 'failed', error: outcome.error, tokensUsed, finishedAt: now }
          : {
              ...released,
              status: 'queued',
              runAfter: outcome.runAfter,
              error: outcome.error,
              attempts: outcome.countAttempt ? job.attempts : job.attempts - 1,
              tokensUsed,
            };
        break;
      }
      case 'stopped':
        if (run.reason === 'lease') {
          // Another worker holds the job now; it records the outcome.
          return;
        }
        changes =
          run.reason === 'cancel'
            ? { ...released, status: 'cancelled', tokensUsed, finishedAt: now }
            : { ...released, status: 'queued', runAfter: now, attempts: job.attempts - 1, tokensUsed };
        break;
    }

    const updated = await this.save(job, changes);
    if (updated) {
      this.props.logger.info(`AI request ${job.id} is ${updated.status}.`, {
        context: 'AgentJobWorker',
        tenant: job.tenantId,
        tokensUsed: updated.tokensUsed,
      });
      await this.props.service.publish(updated).catch(() => undefined);
    }
  }

  /**
   * Records the outcome while this worker still holds the job. If the database can't be reached, the lease lapses and
   * the job runs again, which is safe: a PDF or email job starts its draft again and a form build resumes.
   */
  private async save(job: AgentJob, changes: AgentJobChanges): Promise<AgentJob | null> {
    for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt++) {
      try {
        return await this.props.repository.update(job.id, changes, { leaseOwner: this.owner, statuses: ['running'] });
      } catch (err) {
        this.props.logger.warn(`Saving the outcome of AI request ${job.id} failed: ${errorText(err)}`, {
          context: 'AgentJobWorker',
          tenant: job.tenantId,
        });
        await delay(1000 * attempt, undefined, { ref: false });
      }
    }
    return null;
  }

  private abort(run: ActiveRun, reason: StopReason): void {
    if (!run.controller.signal.aborted) {
      run.reason = reason;
      run.controller.abort();
    }
  }

  private async housekeeping(): Promise<void> {
    const now = this.now();
    if (now - this.lastSettingsRefresh >= SETTINGS_REFRESH_MS) {
      this.lastSettingsRefresh = now;
      await this.props.service.refreshSettings();
    }
    if (now - this.lastPrune >= PRUNE_EVERY_MS) {
      this.lastPrune = now;
      const removed = await this.props.service.prune();
      if (removed) {
        this.props.logger.info(`Removed ${removed} finished AI requests past their retention.`, {
          context: 'AgentJobWorker',
        });
      }
    }
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
