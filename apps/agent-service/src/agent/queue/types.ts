import {
  FORM_GENERATION_AGENT_ID,
  NOTIFICATION_TEMPLATE_AGENT_ID,
  PDF_GENERATION_AGENT_ID,
} from '../model/executionLimits';

/** Agents whose big requests can wait in the queue. Their tools save with the service's own account. */
export const QUEUEABLE_AGENTS: ReadonlySet<string> = new Set([
  FORM_GENERATION_AGENT_ID,
  PDF_GENERATION_AGENT_ID,
  NOTIFICATION_TEMPLATE_AGENT_ID,
]);

/**
 * queued: waiting for its turn; running: a worker holds its lease; review: finished with a draft the user applies or
 * discards; done: finished; failed: stopped for good; cancelled: stopped by a person.
 */
export type JobStatus = 'queued' | 'running' | 'review' | 'done' | 'failed' | 'cancelled';
export const WAITING_STATUSES: JobStatus[] = ['queued', 'running'];
export const FINISHED_STATUSES: JobStatus[] = ['review', 'done', 'failed', 'cancelled'];
export const JOB_STATUSES: JobStatus[] = [...WAITING_STATUSES, ...FINISHED_STATUSES];

/** soon: as soon as there is room; tonight: only in quiet hours. */
export type JobTiming = 'soon' | 'tonight';

export type JobTargetType = 'form' | 'pdf-template' | 'notification-template';

/** What the request works on, such as the form definition being built. */
export interface JobTarget {
  type: JobTargetType;
  id: string;
  name?: string;
}

/** Who asked, as they were when they asked: the job runs on their behalf after their sign-in has expired. */
export interface JobUser {
  id: string;
  name: string;
  email?: string;
  roles: string[];
}

/**
 * The template a PDF or email request works on, copied when it is queued. The agent edits current, never the live
 * template, so nothing changes until the user applies it; base shows whether the live template changed meanwhile.
 */
export interface JobDraft {
  base: Record<string, unknown>;
  current: Record<string, unknown>;
  changedFields: string[];
}

/** Where a form build had got to, so a build stopped by a restart continues instead of starting over. */
export interface FormBuildCheckpoint {
  plan?: unknown;
  savedIndexes: number[];
}

export interface JobProgressStep {
  index: number;
  label: string;
  status: 'pending' | 'running' | 'saved' | 'failed';
}

/** The latest progress of a running job, as the user sees it. */
export interface JobProgress {
  message?: string;
  total?: number;
  saved?: number;
  current?: string;
  steps?: JobProgressStep[];
  /** Set while the job waits for room on the model key. */
  waitingUntil?: string;
  updatedAt: string;
}

export interface JobResult {
  /** The agent's reply. */
  text?: string;
  /** A short line for lists and alerts, such as "12 pages, 84 questions". */
  summary?: string;
  /** How the user resolved a review: applied the draft, or discarded it. */
  resolution?: 'applied' | 'discarded';
  resolvedAt?: string;
  /** Who applied or discarded the draft: the owner, or a tenant admin. */
  resolvedBy?: { id: string; name: string };
}

export interface AgentJob {
  id: string;
  tenantId: string;
  tenantName?: string;
  user: JobUser;
  agentId: string;
  threadId: string;
  title: string;
  target: JobTarget;
  /** The user's message as sent: text parts and file service URNs. */
  content: unknown[];
  /** The editor context sent with the message. */
  context: Record<string, unknown>;
  timing: JobTiming;
  status: JobStatus;
  /** Order in line; lower runs first. */
  sortKey: number;
  estimateTokens: number;
  runAfter: Date;
  attempts: number;
  maxAttempts: number;
  leaseOwner?: string;
  leaseExpiresAt?: Date;
  cancelRequested: boolean;
  progress?: JobProgress;
  checkpoint?: FormBuildCheckpoint;
  draft?: JobDraft;
  result?: JobResult;
  /** Why the job failed, in plain words. */
  error?: string;
  tokensUsed: number;
  notifyEmail: boolean;
  createdAt: Date;
  updatedAt: Date;
  startedAt?: Date;
  finishedAt?: Date;
  expiresAt: Date;
}

export type NewAgentJob = Pick<
  AgentJob,
  | 'id'
  | 'tenantId'
  | 'tenantName'
  | 'user'
  | 'agentId'
  | 'threadId'
  | 'title'
  | 'target'
  | 'content'
  | 'context'
  | 'timing'
  | 'estimateTokens'
  | 'maxAttempts'
  | 'draft'
  | 'notifyEmail'
  | 'expiresAt'
>;

/** Fields a job's owner, its worker or the platform team may change after it is created. */
export type AgentJobChanges = Partial<
  Pick<
    AgentJob,
    | 'status'
    | 'timing'
    | 'sortKey'
    | 'runAfter'
    | 'attempts'
    | 'leaseOwner'
    | 'leaseExpiresAt'
    | 'cancelRequested'
    | 'progress'
    | 'checkpoint'
    | 'draft'
    | 'result'
    | 'error'
    | 'tokensUsed'
    | 'startedAt'
    | 'finishedAt'
  >
>;

/** Guards a change so it only applies while the job is still in a state the caller saw. */
export interface JobChangeGuard {
  statuses?: JobStatus[];
  leaseOwner?: string;
}

export interface JobCriteria {
  tenantId: string;
  userId?: string;
  threadId?: string;
  agentId?: string;
  targetId?: string;
  statuses?: JobStatus[];
}

export type JobCounts = Record<JobStatus, number>;

export interface QueueSettings {
  /** Stops background runs; live chats are unaffected. */
  paused: boolean;
  /** Local times, as HH:mm, in the queue's time zone. */
  quietHours: { start: string; end: string };
  /** A request estimated to need more tokens than this is queued. */
  autoQueueTokens: number;
  /** A document attached to a form build with at least this many pages, or characters, is queued. */
  autoQueuePages: number;
  autoQueueCharacters: number;
  /** Share of the model key's limits background runs may use, from 0 to 1. */
  backgroundShare: { day: number; quiet: number };
  maxWaitingPerUser: number;
  /** Days finished requests and their chats are kept. */
  retentionDays: number;
}

export interface UserPreferences {
  emailOnFinish: boolean;
}
