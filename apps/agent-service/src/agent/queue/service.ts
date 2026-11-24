import { AdspId, isAllowedUser, UnauthorizedUserError, type User } from '@abgov/adsp-service-sdk';
import { InvalidOperationError, NotFoundError } from '@core-services/core-common';
import * as HttpStatusCodes from 'http-status-codes';
import { v4 as uuid } from 'uuid';
import type { Logger } from 'winston';
import { environment } from '../../environments/environment';
import { titleOf } from '../model/broker';
import { TENANT_ADMIN_ROLE } from '../usage/access';
import type { KeyUsageLimits, UsageLedger } from '../usage/ledger';
import type { AgentJobRepository } from './repository';
import { defaultQueueSettings, isQuietHours, mergeQueueSettings, backgroundShareAt } from './settings';
import type { SizeCheck } from './sizeCheck';
import { changedTemplateFields, hasDraft, type TemplateStore } from './templates';
import type {
  AgentJob,
  AgentJobChanges,
  JobCounts,
  JobDraft,
  JobStatus,
  JobTiming,
  QueueSettings,
} from './types';
import { FINISHED_STATUSES } from './types';
import { placeInLine, toJobView, type AgentJobDetail, type AgentJobView, type LinePlacement } from './views';

/**
 * The live template changed since the request was queued, so applying its draft would replace someone's work. An
 * InvalidOperationError, so the service error handler answers with its status, 409.
 */
export class TemplateChangedError extends InvalidOperationError {
  constructor(message: string) {
    super(message, { statusCode: HttpStatusCodes.CONFLICT });
    Object.setPrototypeOf(this, TemplateChangedError.prototype);
  }
}

/** Tells the person who asked, and anyone watching, that a job changed. */
export interface JobNotifier {
  updated(job: AgentJob, view: AgentJobView): void;
  /** The job finished; also signals the domain event that emails the user when they opted in. */
  finished(job: AgentJob, view: AgentJobView): void;
}

export type JobOperation = 'cancel' | 'run-soon' | 'run-tonight' | 'retry' | 'apply' | 'discard';

export interface SubmitJob {
  tenant: { id: string; name?: string };
  user: User;
  agentId: string;
  threadId: string;
  content: unknown[];
  context: Record<string, unknown>;
  timing: JobTiming;
  check: Pick<SizeCheck, 'estimateTokens' | 'target' | 'reason'>;
}

export interface JobListQuery {
  statuses?: JobStatus[];
  agentId?: string;
  targetId?: string;
  scope?: 'mine' | 'tenant';
  top?: number;
  after?: string;
}

interface QueueServiceProps {
  repository: AgentJobRepository;
  templates: TemplateStore;
  notifier: JobNotifier;
  ledger: Pick<UsageLedger, 'limits' | 'recentTokens'>;
  logger: Logger;
  timeZone?: string;
  now?: () => number;
}

// A request's message and editor context are kept with it; this keeps one runaway request from filling the table.
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Queues big AI requests and lets people follow, change and resolve them. */
export class AgentQueueService {
  private settings: QueueSettings = defaultQueueSettings();
  private readonly timeZone: string;
  private readonly now: () => number;

  constructor(private readonly props: QueueServiceProps) {
    this.timeZone = props.timeZone ?? environment.AGENT_QUEUE_TIME_ZONE;
    this.now = props.now ?? Date.now;
  }

  get durable(): boolean {
    return this.props.repository.durable;
  }

  get limits(): KeyUsageLimits {
    return this.props.ledger.limits;
  }

  async initialize(): Promise<void> {
    await this.props.repository.initialize();
    await this.refreshSettings();
  }

  getSettings(): QueueSettings {
    return this.settings;
  }

  /** Reloads settings saved by any pod; values that no longer validate fall back to the defaults. */
  async refreshSettings(): Promise<QueueSettings> {
    const saved = await this.props.repository.getSettings();
    try {
      this.settings = mergeQueueSettings(defaultQueueSettings(), saved ?? {});
    } catch (err) {
      this.props.logger.warn(`Ignoring saved queue settings that are no longer valid: ${err}`, {
        context: 'AgentQueue',
      });
      this.settings = defaultQueueSettings();
    }
    return this.settings;
  }

  async saveSettings(update: unknown, user: User): Promise<QueueSettings> {
    const next = mergeQueueSettings(await this.refreshSettings(), update);
    await this.props.repository.saveSettings(next, user.id);
    this.settings = next;
    return next;
  }

  isQuietNow(): boolean {
    return isQuietHours(new Date(this.now()), this.settings, this.timeZone);
  }

  async submit({ tenant, user, agentId, threadId, content, context, timing, check }: SubmitJob): Promise<AgentJobView> {
    const { repository, templates } = this.props;
    const target = check.target;
    if (!target) {
      throw new InvalidOperationError('This request does not say which form or template it is for.');
    }
    if (Buffer.byteLength(JSON.stringify({ content, context })) > MAX_REQUEST_BYTES) {
      throw new InvalidOperationError('This request is too large to keep in the queue.');
    }

    const waiting = await repository.count({ tenantId: tenant.id, userId: user.id });
    if (waiting.queued + waiting.running >= this.settings.maxWaitingPerUser) {
      throw new InvalidOperationError(
        `You already have ${this.settings.maxWaitingPerUser} AI requests waiting. Wait for one to finish, or cancel one on the AI requests page.`,
      );
    }

    let draft: JobDraft | undefined;
    if (hasDraft(target)) {
      const base = await templates.read(tenant.id, target, context);
      draft = { base, current: base, changedFields: [] };
    }
    const preferences = await repository.getPreferences(tenant.id, user.id);

    const job = await repository.create({
      id: uuid(),
      tenantId: tenant.id,
      tenantName: tenant.name,
      user: { id: user.id, name: user.name, email: user.email, roles: user.roles ?? [] },
      agentId,
      threadId,
      title: titleOf({ role: 'user', content: content as never }) ?? 'AI request',
      target,
      content,
      context,
      timing,
      estimateTokens: check.estimateTokens,
      maxAttempts: environment.AGENT_QUEUE_MAX_ATTEMPTS,
      draft,
      notifyEmail: preferences.emailOnFinish,
      expiresAt: new Date(this.now() + this.settings.retentionDays * DAY_MS),
    });

    this.props.logger.info(`Queued a request to agent ${agentId} for ${user.name} (ID: ${user.id}).`, {
      context: 'AgentQueue',
      tenant: tenant.id,
      jobId: job.id,
      estimateTokens: check.estimateTokens,
      timing,
    });
    return this.publish(job);
  }

  /** The views of jobs, with each waiting job's place in line. */
  async views(jobs: AgentJob[]): Promise<AgentJobView[]> {
    const placements = jobs.some((job) => job.status === 'queued') ? await this.placements() : new Map();
    return jobs.map((job) => toJobView(job, placements.get(job.id)));
  }

  async view(job: AgentJob): Promise<AgentJobView> {
    return (await this.views([job]))[0];
  }

  async detail(job: AgentJob): Promise<AgentJobDetail> {
    const view = await this.view(job);
    if (!job.draft || job.status !== 'review') {
      return { ...view, ...(job.draft ? { draft: job.draft } : {}) };
    }

    let liveChanged = false;
    try {
      const live = await this.props.templates.read(job.tenantId, job.target, job.context);
      liveChanged = changedTemplateFields(job.target, job.draft.base, live).length > 0;
    } catch {
      liveChanged = true;
    }
    return { ...view, draft: job.draft, liveChanged };
  }

  /** Tells the job's owner it changed. */
  async publish(job: AgentJob): Promise<AgentJobView> {
    const view = await this.view(job);
    if (FINISHED_STATUSES.includes(job.status) && job.status !== 'cancelled') {
      this.props.notifier.finished(job, view);
    } else {
      this.props.notifier.updated(job, view);
    }
    return view;
  }

  private async placements(): Promise<Map<string, LinePlacement>> {
    return placeInLine(await this.props.repository.line(), {
      now: new Date(this.now()),
      settings: this.settings,
      per5Minutes: this.limits.per5Minutes,
      timeZone: this.timeZone,
      isQuiet: this.isQuietNow(),
    });
  }

  /** A job the user may see and change: their own, or any in their tenant for a tenant administrator. */
  async getForUser(jobId: string, user: User, tenantId: string): Promise<AgentJob> {
    const job = await this.props.repository.get(jobId);
    if (!job || job.tenantId !== tenantId) {
      throw new NotFoundError('AI request', jobId);
    }
    if (job.user.id !== user.id && !isTenantAdmin(user, tenantId)) {
      throw new UnauthorizedUserError('access this AI request', user);
    }
    return job;
  }

  async list(user: User, tenantId: string, { scope, statuses, agentId, targetId, top = 20, after }: JobListQuery) {
    if (scope === 'tenant' && !isTenantAdmin(user, tenantId)) {
      throw new UnauthorizedUserError("see the tenant's AI requests", user);
    }
    const page = await this.props.repository.find(
      { tenantId, userId: scope === 'tenant' ? undefined : user.id, agentId, targetId, statuses },
      Math.min(Math.max(top, 1), 100),
      after,
    );
    return { results: await this.views(page.results), page: { after, next: page.next, size: page.results.length } };
  }

  async summary(user: User, tenantId: string) {
    const { repository } = this.props;
    const [counts, latest, preferences] = await Promise.all([
      repository.count({ tenantId, userId: user.id }),
      repository.find({ tenantId, userId: user.id, statuses: ['review', 'done', 'failed'] }, 5),
      repository.getPreferences(tenantId, user.id),
    ]);
    return {
      enabled: true,
      counts: counts as JobCounts,
      latest: await this.views(latest.results),
      emailOnFinish: preferences.emailOnFinish,
      quietHours: { ...this.settings.quietHours, now: this.isQuietNow() },
    };
  }

  /** A request of the user's chat that is still waiting or running, if any. */
  async findWaitingInThread(user: User, tenantId: string, threadId: string): Promise<AgentJob | undefined> {
    const { results } = await this.props.repository.find(
      { tenantId, userId: user.id, threadId, statuses: ['queued', 'running'] },
      1,
    );
    return results[0];
  }

  /** A request of the user's chat that still needs the chat: waiting, running, or ready for review. */
  async findOpenInThread(user: User, tenantId: string, threadId: string): Promise<AgentJob | undefined> {
    const { results } = await this.props.repository.find(
      { tenantId, userId: user.id, threadId, statuses: ['queued', 'running', 'review'] },
      1,
    );
    return results[0];
  }

  /** The user's requests in the given chats, by chat, so a chat list can show each chat's request. */
  async findByThreads(user: User, tenantId: string, agentId: string, threadIds: string[]): Promise<Map<string, AgentJob>> {
    const wanted = new Set(threadIds);
    const { results } = await this.props.repository.find({ tenantId, userId: user.id, agentId }, 100);
    return new Map(results.filter((job) => wanted.has(job.threadId)).map((job) => [job.threadId, job]));
  }

  async setEmailOnFinish(user: User, tenantId: string, emailOnFinish: boolean): Promise<{ emailOnFinish: boolean }> {
    await this.props.repository.savePreferences(tenantId, user.id, { emailOnFinish });
    return { emailOnFinish };
  }

  async operate(job: AgentJob, user: User, operation: JobOperation, force = false): Promise<AgentJobView> {
    switch (operation) {
      case 'cancel':
        return this.cancel(job);
      case 'run-soon':
      case 'run-tonight':
        return this.change(job, { timing: operation === 'run-soon' ? 'soon' : 'tonight' }, ['queued']);
      case 'retry':
        return this.retry(job);
      case 'apply':
        return this.apply(job, user, force);
      case 'discard':
        return this.resolve(job, user, 'discarded');
      default:
        throw new InvalidOperationError(`Operation ${operation} is not supported.`);
    }
  }

  /** Saves the draft after a follow-up message edited it, while the request is still waiting for review. */
  async saveDraft(job: AgentJob, current: Record<string, unknown>): Promise<AgentJobView> {
    const draft: JobDraft = {
      ...job.draft,
      current,
      changedFields: changedTemplateFields(job.target, job.draft?.base, current),
    };
    return this.change(job, { draft }, ['review']);
  }

  async overview() {
    const { ledger, repository } = this.props;
    const settings = await this.refreshSettings();
    const [line, recent] = await Promise.all([repository.line(), ledger.recentTokens()]);
    return {
      settings,
      quietNow: this.isQuietNow(),
      share: backgroundShareAt(new Date(this.now()), settings, this.timeZone),
      usage: { last5Minutes: recent.last5Minutes, per5Minutes: this.limits.per5Minutes },
      line: await this.views(line),
    };
  }

  async moveInLine(jobId: string, direction: 'up' | 'down'): Promise<void> {
    if (!(await this.props.repository.move(jobId, direction))) {
      throw new InvalidOperationError('Only a waiting request with another one beside it can move.');
    }
  }

  /** Cancels any tenant's request, for the platform team. */
  async cancelInLine(jobId: string): Promise<AgentJobView> {
    const job = await this.props.repository.get(jobId);
    if (!job) {
      throw new NotFoundError('AI request', jobId);
    }
    return this.cancel(job);
  }

  async prune(): Promise<number> {
    return this.props.repository.prune();
  }

  private async cancel(job: AgentJob): Promise<AgentJobView> {
    const { repository } = this.props;
    const cancelled = await repository.update(
      job.id,
      { status: 'cancelled', cancelRequested: true, finishedAt: new Date(this.now()) },
      { statuses: ['queued'] },
    );
    if (cancelled) {
      return this.publish(cancelled);
    }

    // A running job stops at its worker's next heartbeat; the worker marks it cancelled.
    const stopping = await repository.update(job.id, { cancelRequested: true }, { statuses: ['running'] });
    if (stopping) {
      return this.publish(stopping);
    }
    throw new InvalidOperationError('This request has already finished.');
  }

  private async retry(job: AgentJob): Promise<AgentJobView> {
    if (!['failed', 'cancelled'].includes(job.status)) {
      throw new InvalidOperationError('Only a request that did not finish can be tried again.');
    }

    // Start from the live template as it is now; a request that failed because it changed would fail again.
    let draft = job.draft;
    if (hasDraft(job.target)) {
      const base = await this.props.templates.read(job.tenantId, job.target, job.context);
      draft = { base, current: base, changedFields: [] };
    }

    return this.change(
      job,
      {
        status: 'queued',
        attempts: 0,
        sortKey: this.now(),
        runAfter: new Date(this.now()),
        cancelRequested: false,
        error: null,
        finishedAt: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        progress: null,
        result: null,
        draft,
      },
      ['failed', 'cancelled'],
    );
  }

  private async apply(job: AgentJob, user: User, force: boolean): Promise<AgentJobView> {
    if (job.status !== 'review' || !job.draft) {
      throw new InvalidOperationError('Only a request waiting for review can be applied.');
    }

    const { templates, logger } = this.props;
    const live = await templates.read(job.tenantId, job.target, job.context);
    if (!force && changedTemplateFields(job.target, job.draft.base, live).length) {
      throw new TemplateChangedError(
        'The template changed since this request was queued. Applying it replaces those changes.',
      );
    }

    await templates.write(job.tenantId, job.target, job.context, job.draft.current);
    logger.info(`Applied the draft of AI request ${job.id} for ${user.name} (ID: ${user.id}).`, {
      context: 'AgentQueue',
      tenant: job.tenantId,
      fields: job.draft.changedFields,
    });
    return this.resolve(job, user, 'applied');
  }

  private resolve(job: AgentJob, user: User, resolution: 'applied' | 'discarded'): Promise<AgentJobView> {
    if (job.status !== 'review') {
      throw new InvalidOperationError('Only a request waiting for review can be applied or discarded.');
    }
    const result = {
      ...job.result,
      resolution,
      resolvedAt: new Date(this.now()).toISOString(),
      resolvedBy: { id: user.id, name: user.name },
    };
    return this.change(job, { status: 'done', result }, ['review']);
  }

  private async change(job: AgentJob, changes: AgentJobChanges, statuses: JobStatus[]): Promise<AgentJobView> {
    const updated = await this.props.repository.update(job.id, changes, { statuses });
    if (!updated) {
      throw new InvalidOperationError('This request changed meanwhile. Refresh and try again.');
    }
    // Resolving a review is the user's own action, so it isn't announced as a newly finished request.
    const view = await this.view(updated);
    this.props.notifier.updated(updated, view);
    return view;
  }
}

function isTenantAdmin(user: User, tenantId: string): boolean {
  return isAllowedUser(user, AdspId.parse(tenantId), TENANT_ADMIN_ROLE);
}
