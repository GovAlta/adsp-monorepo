import { AdspId, type TokenProvider, type User } from '@abgov/adsp-service-sdk';
import type { Logger } from 'winston';
import { environment } from '../../environments/environment';
import type { AgentBroker } from '../model/broker';
import { readReplyUsage, UsageRecorder } from '../model/conversationUsage';
import { runWithModelWaits, setModelWaitListener } from '../model/rateLimitWait';
import {
  describeModelFailure,
  getRateLimitRetryAfterMs,
  isModelRateLimit,
  mapAgentStreamError,
  STREAM_ERROR_CODES,
} from '../model/streamAbort';
import { runWithUsageContext } from '../usage/context';
import type { JobRunHandle } from './jobContext';
import { runAsBackgroundWork } from './pacer';
import { changedTemplateFields, hasDraft, type TemplateStore } from './templates';
import type { AgentJob, FormBuildCheckpoint, JobDraft, JobProgress, JobProgressStep, JobResult } from './types';

/** How a run ended, for the worker to record. */
export type JobOutcome =
  | { status: 'review' | 'done'; result: JobResult; draft?: JobDraft; tokensUsed: number; progress?: JobProgress }
  /** Try again later; a refusal for the key's limit doesn't use up one of the job's tries. */
  | { status: 'retry'; runAfter: Date; error: string; countAttempt: boolean; tokensUsed: number }
  | { status: 'failed'; error: string; tokensUsed: number }
  /** Stopped from outside: cancelled, shutting down, or the worker lost the job. */
  | { status: 'stopped'; tokensUsed: number };

export interface JobRun {
  job: AgentJob;
  signal: AbortSignal;
  reportProgress(progress: JobProgress): void;
  saveCheckpoint(checkpoint: FormBuildCheckpoint): Promise<void>;
}

interface RunnerProps {
  logger: Logger;
  tokenProvider: Pick<TokenProvider, 'getAccessToken'>;
  templates: TemplateStore;
  getBroker(tenantId: AdspId, agentId: string): Promise<AgentBroker | undefined>;
  now?: () => number;
}

const RATE_LIMIT_RETRY_MS = 60_000;
const RETRY_BACKOFF_MS = 30_000;
const FORM_GENERATION_PROGRESS = 'form-generation-progress';
const FORM_BUILD_TOOL = 'formGenerationRun';

interface Chunk {
  type: string;
  payload?: Record<string, unknown>;
}

interface FormProgressEvent {
  type?: string;
  phase?: string;
  total?: number;
  steps?: { index: number; label: string }[];
  index?: number;
  label?: string;
  status?: string;
  saved?: number;
  waitMs?: number;
}

/** Follows a form build's progress events, to show users where a background build has got to. */
class ProgressTracker {
  private steps: JobProgressStep[] = [];
  private message = 'Getting started';
  private waitingUntil?: string;

  constructor(private readonly now: () => number) {}

  onFormEvent(event: FormProgressEvent): void {
    if (event?.type !== FORM_GENERATION_PROGRESS) {
      return;
    }
    switch (event.phase) {
      case 'plan':
        this.steps = (event.steps ?? []).map(({ index, label }) => ({ index, label, status: 'pending' }));
        this.message = `Planned ${this.steps.length} steps`;
        break;
      case 'step': {
        const step = this.steps.find((candidate) => candidate.index === event.index);
        if (step) {
          step.status = event.status === 'saved' ? 'saved' : event.status === 'failed' ? 'failed' : 'running';
        }
        const position = this.steps.findIndex((candidate) => candidate.index === event.index) + 1;
        this.message = `Step ${position} of ${this.steps.length} — ${event.label}`;
        break;
      }
      case 'waiting':
        this.waitingUntil = new Date(this.now() + (event.waitMs ?? 0)).toISOString();
        break;
      case 'resumed':
        this.waitingUntil = undefined;
        break;
      case 'complete':
        this.message = 'Checking the finished form';
        break;
    }
  }

  wait(waiting: boolean): void {
    this.waitingUntil = waiting ? new Date(this.now()).toISOString() : undefined;
  }

  get progress(): JobProgress {
    const saved = this.steps.filter((step) => step.status === 'saved').length;
    return {
      message: this.waitingUntil ? 'Waiting for spare room on the AI service' : this.message,
      ...(this.steps.length
        ? {
            total: this.steps.length,
            saved,
            current: this.steps.find((step) => step.status === 'running')?.label,
            steps: this.steps.map((step) => ({ ...step })),
          }
        : {}),
      ...(this.waitingUntil ? { waitingUntil: this.waitingUntil } : {}),
      updatedAt: new Date(this.now()).toISOString(),
    };
  }
}

function urnsOf(content: unknown[]): string[] {
  return content
    .map((part) => {
      const { type, data, image } = (part ?? {}) as { type?: string; data?: unknown; image?: unknown };
      const value = type === 'file' ? data : type === 'image' ? image : undefined;
      return typeof value === 'string' && AdspId.isAdspId(value) ? value : undefined;
    })
    .filter(Boolean);
}

interface FormBuildResult {
  saved?: number;
  total?: number;
  controlCount?: number;
  failures?: unknown[];
  validation?: { ok?: boolean };
}

function summarizeFormBuild(result: FormBuildResult | undefined): string | undefined {
  if (!result?.total) {
    return undefined;
  }
  const issues = (result.failures?.length ?? 0) + (result.validation?.ok === false ? 1 : 0);
  return (
    `Built ${result.saved} of ${result.total} steps, ${result.controlCount ?? 0} questions.` +
    (issues ? ` ${issues} thing${issues === 1 ? '' : 's'} to check.` : '')
  );
}

/**
 * Runs a queued request through its agent as a background job: as the user who asked, with the service's account,
 * paced to the spare room on the model key. PDF and email requests edit a draft; form builds save as they go and can
 * resume after a restart.
 */
export class AgentJobRunner {
  private readonly now: () => number;

  constructor(private readonly props: RunnerProps) {
    this.now = props.now ?? Date.now;
  }

  async run(run: JobRun): Promise<JobOutcome> {
    const { job } = run;
    const usage = new UsageRecorder();
    const tracker = new ProgressTracker(this.now);
    let tokensUsed = 0;

    try {
      const broker = await this.props.getBroker(AdspId.parse(job.tenantId), job.agentId);
      if (!broker) {
        return { status: 'failed', error: 'This AI assistant is no longer available.', tokensUsed };
      }

      const draftState = await this.prepareDraft(job);
      if (typeof draftState === 'string') {
        return { status: 'failed', error: draftState, tokensUsed };
      }

      const handle: JobRunHandle = {
        jobId: job.id,
        attachmentUrns: new Set(urnsOf(job.content)),
        ...(draftState
          ? {
              draft: {
                read: () => structuredClone(draftState.current),
                write: (fields) => {
                  draftState.current = { ...draftState.current, ...fields };
                },
              },
            }
          : {}),
        ...(job.target.type === 'form'
          ? { formBuild: { checkpoint: job.checkpoint, save: (checkpoint) => run.saveCheckpoint(checkpoint) } }
          : {}),
      };
      // The email agent reads the template from the editor context; a queued request edits its draft instead.
      const context =
        draftState && job.target.type === 'notification-template'
          ? { ...job.context, emailTemplate: draftState.current }
          : job.context;

      const report = () => run.reportProgress(tracker.progress);
      const paceListener = {
        onWait: () => {
          tracker.wait(true);
          report();
        },
        onResume: () => {
          tracker.wait(false);
          report();
        },
      };

      const { text, formBuild, reply } = await runWithUsageContext(
        { tenantId: job.tenantId, tenantName: job.tenantName, userId: job.user.id, agent: job.agentId },
        () =>
          runWithModelWaits(() => {
            setModelWaitListener({ onWait: paceListener.onWait, onResume: paceListener.onResume });
            return runAsBackgroundWork(paceListener, async () => {
              const result = await broker.stream(
                await this.userOf(job),
                job.threadId,
                // The input processors replace attachments in place, so the stored message is copied.
                { role: 'user', content: structuredClone(job.content) as never },
                context,
                usage,
                {
                  job: handle,
                  abortSignal: run.signal,
                  timeoutMs: environment.AGENT_QUEUE_JOB_TIMEOUT_MS,
                  threadExpiresAt: job.expiresAt.getTime(),
                },
              );
              return this.consume(result, tracker, report);
            });
          }),
      );
      tokensUsed = (await readReplyUsage(reply, usage, environment.AGENT_MODEL_CONTEXT_TOKENS).catch(() => undefined))
        ?.totalTokens ?? usage.total.totalTokens;
      // A stopped reply can end its stream quietly rather than throw; what it wrote so far is not a finished answer.
      if (run.signal.aborted) {
        return { status: 'stopped', tokensUsed };
      }

      if (draftState) {
        const changedFields = changedTemplateFields(job.target, job.draft.base, draftState.current);
        const draft: JobDraft = { base: job.draft.base, current: draftState.current, changedFields };
        return {
          status: changedFields.length ? 'review' : 'done',
          result: {
            text,
            summary: changedFields.length ? `Changes ${changedFields.join(', ')}` : 'No changes to the template',
          },
          draft,
          tokensUsed,
          progress: { message: 'Finished', updatedAt: new Date(this.now()).toISOString() },
        };
      }

      return {
        status: 'done',
        result: { text, summary: summarizeFormBuild(formBuild) },
        tokensUsed,
        progress: { ...tracker.progress, message: 'Finished' },
      };
    } catch (err) {
      tokensUsed = tokensUsed || usage.total.totalTokens;
      return this.outcomeOfError(job, err, run.signal, tokensUsed);
    }
  }

  /** The draft a PDF or email request edits, fresh from its base each try; a message when the template moved on. */
  private async prepareDraft(job: AgentJob): Promise<{ current: Record<string, unknown> } | string | undefined> {
    if (!hasDraft(job.target) || !job.draft) {
      return undefined;
    }

    let live: Record<string, unknown>;
    try {
      live = await this.props.templates.read(job.tenantId, job.target, job.context);
    } catch (err) {
      return err instanceof Error ? err.message : 'The template could not be read.';
    }
    if (changedTemplateFields(job.target, job.draft.base, live).length) {
      return 'Someone changed the template while this was waiting. Try again to run it on the latest version.';
    }
    return { current: structuredClone(job.draft.base) };
  }

  private async userOf(job: AgentJob): Promise<User> {
    return {
      id: job.user.id,
      name: job.user.name,
      email: job.user.email,
      roles: job.user.roles,
      tenantId: AdspId.parse(job.tenantId),
      isCore: false,
      // The user's own sign-in has expired by the time a queued request runs, so tools use the service's account;
      // the job can only reach what the user attached and the form or template the request is about.
      token: {
        bearer: await this.props.tokenProvider.getAccessToken(),
        azp: '',
        aud: '',
        iss: '',
        email_verified: false,
      },
    };
  }

  private async consume(
    result: Awaited<ReturnType<AgentBroker['stream']>>,
    tracker: ProgressTracker,
    report: () => void,
  ): Promise<{ text: string; formBuild?: FormBuildResult; reply: typeof result }> {
    let text = '';
    let formBuild: FormBuildResult | undefined;
    for await (const chunk of (result as unknown as { fullStream: AsyncIterable<Chunk> }).fullStream) {
      const payload = chunk.payload ?? {};
      switch (chunk.type) {
        case 'text-delta':
          text += typeof payload.text === 'string' ? payload.text : '';
          break;
        case 'tool-output':
          tracker.onFormEvent(payload.output as FormProgressEvent);
          report();
          break;
        case 'tool-result':
          if (payload.toolName === FORM_BUILD_TOOL) {
            formBuild = payload.result as FormBuildResult;
          }
          break;
        case 'tripwire':
          throw new BlockedRequestError();
        case 'abort':
          throw new StoppedEarlyError();
        case 'error':
          throw payload.error ?? payload;
      }
    }
    return { text: text.trim(), formBuild, reply: result };
  }

  private outcomeOfError(job: AgentJob, err: unknown, signal: AbortSignal, tokensUsed: number): JobOutcome {
    if (signal.aborted) {
      return { status: 'stopped', tokensUsed };
    }
    if (err instanceof BlockedRequestError || err instanceof StoppedEarlyError) {
      return { status: 'failed', error: err.message, tokensUsed };
    }
    if (isModelRateLimit(err)) {
      return {
        status: 'retry',
        runAfter: new Date(this.now() + (getRateLimitRetryAfterMs(err) ?? RATE_LIMIT_RETRY_MS)),
        error: 'Waiting for the AI service to have room.',
        countAttempt: false,
        tokensUsed,
      };
    }

    const mapped = mapAgentStreamError(err);
    if (mapped?.code === STREAM_ERROR_CODES.GENERATION_DEADLINE) {
      return {
        status: 'failed',
        error: 'It took longer than the time allowed. Anything already saved is kept.',
        tokensUsed,
      };
    }

    const error = mapped?.message ?? describeModelFailure(err) ?? 'Something went wrong while it ran.';
    this.props.logger.warn(`AI request ${job.id} failed on try ${job.attempts}: ${errorText(err)}`, {
      context: 'AgentJobRunner',
      tenant: job.tenantId,
    });
    return {
      status: 'retry',
      runAfter: new Date(this.now() + RETRY_BACKOFF_MS * 2 ** Math.max(job.attempts - 1, 0)),
      error,
      countAttempt: true,
      tokensUsed,
    };
  }
}

/** The agent's own time or step limit stopped the reply. */
class StoppedEarlyError extends Error {
  constructor() {
    super('It stopped before finishing, at its time or step limit. Anything already saved is kept.');
  }
}

class BlockedRequestError extends Error {
  constructor() {
    super("The request was blocked by the AI service's safety check. Rephrase it and try again.");
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
