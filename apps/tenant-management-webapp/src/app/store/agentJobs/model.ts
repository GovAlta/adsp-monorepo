export type JobStatus = 'queued' | 'running' | 'review' | 'done' | 'failed' | 'cancelled';
export type JobTiming = 'soon' | 'tonight';
export type JobTargetType = 'form' | 'pdf-template' | 'notification-template';
export type JobOperation = 'cancel' | 'run-soon' | 'run-tonight' | 'retry' | 'apply' | 'discard';
export type QueueOperation = 'move-up' | 'move-down' | 'cancel';

export interface JobProgressStep {
  index: number;
  label: string;
  status: 'pending' | 'running' | 'saved' | 'failed';
}

export interface JobProgress {
  message?: string;
  total?: number;
  saved?: number;
  current?: string;
  steps?: JobProgressStep[];
  waitingUntil?: string;
  updatedAt: string;
}

export interface JobResult {
  text?: string;
  summary?: string;
  resolution?: 'applied' | 'discarded';
  resolvedAt?: string;
  /** Who applied or discarded the draft: the owner, or a tenant admin. */
  resolvedBy?: { id: string; name: string };
}

/** A big AI request that waits in agent-service's queue and runs in the background. */
export interface AgentJobView {
  id: string;
  agentId: string;
  agentName: string;
  threadId: string;
  title: string;
  target: { type: JobTargetType; id: string; name?: string };
  status: JobStatus;
  timing: JobTiming;
  position?: number;
  estimatedStart?: string;
  estimateTokens: number;
  tokensUsed: number;
  progress?: JobProgress;
  result?: JobResult;
  error?: string;
  changedFields?: string[];
  user: { id: string; name: string };
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  expiresAt: string;
  tenantName?: string;
}

export interface AgentJobDetail extends AgentJobView {
  draft?: { base: Record<string, string>; current: Record<string, string>; changedFields: string[] };
  liveChanged?: boolean;
}

export type JobCounts = Record<JobStatus, number>;

export interface JobSummary {
  enabled: boolean;
  counts: JobCounts;
  latest: AgentJobView[];
  emailOnFinish: boolean;
  quietHours: { start: string; end: string; now: boolean };
}

export interface JobPage {
  results: AgentJobView[];
  page: { after?: string; next?: string; size: number };
}

export interface JobCriteria {
  status?: JobStatus[];
  agentId?: string;
  targetId?: string;
  scope?: 'mine' | 'tenant';
  top?: number;
  after?: string;
}

export interface ThreadMessage {
  id: string;
  role: 'user' | 'agent';
  createdAt: string;
  text: string;
  files: { filename: string }[];
  toolCalls: { toolCallId: string; toolName: string; args: unknown; result?: unknown; error?: unknown }[];
}

export interface ThreadSummary {
  threadId: string;
  title?: string;
  targetId?: string;
  updatedAt: string;
  expiresAt?: string;
  jobId?: string;
  jobStatus?: JobStatus;
}

export interface SizeCheck {
  size: 'small' | 'big';
  queueable: boolean;
  estimateTokens: number;
  reason?: string;
}

export interface QueueSettings {
  paused: boolean;
  quietHours: { start: string; end: string };
  autoQueueTokens: number;
  autoQueuePages: number;
  autoQueueCharacters: number;
  backgroundShare: { day: number; quiet: number };
  maxWaitingPerUser: number;
  retentionDays: number;
}

export interface QueueOverview {
  settings: QueueSettings;
  quietNow: boolean;
  share: number;
  usage: { last5Minutes: number; per5Minutes: number };
  line: AgentJobView[];
}

export const WAITING_STATUSES: JobStatus[] = ['queued', 'running'];
export const FINISHED_STATUSES: JobStatus[] = ['review', 'done', 'failed', 'cancelled'];

/** The page of requests the AI requests page shows, and what it was asked for. */
export interface JobListState {
  criteria: JobCriteria;
  results: AgentJobView[];
  next?: string;
  loaded: boolean;
  /** Why the latest load failed; the results of the load before it stay shown. */
  error?: string;
}

/** The request open on its own page, with its saved conversation. */
export interface JobDetailState {
  jobId?: string;
  job?: AgentJobDetail;
  messages?: ThreadMessage[];
  error?: string;
}

export interface AgentJobsState {
  /** Undefined until loaded, and again whenever it can't be read; the queue UI is hidden then. */
  summary?: JobSummary;
  list: JobListState;
  detail: JobDetailState;
  /** The platform team's view of the queue; undefined for everyone else. */
  queue?: QueueOverview;
  /** The status each request had when last seen, to tell when one finishes. */
  statuses: Record<string, JobStatus>;
  /** Requests that just finished and haven't been announced yet. */
  notices: AgentJobView[];
  /** Finishes already announced, as `${jobId}@${finishedAt}`, so a request is announced once per run. */
  announced: string[];
  busy: { list: boolean; detail: boolean };
}
