import { FORM_GENERATION_AGENT_ID, NOTIFICATION_TEMPLATE_AGENT_ID, PDF_GENERATION_AGENT_ID } from '../model/executionLimits';
import { nextQuietStart } from './settings';
import type { AgentJob, JobDraft, QueueSettings } from './types';

export const AGENT_NAMES: Record<string, string> = {
  [FORM_GENERATION_AGENT_ID]: 'Form AI',
  [PDF_GENERATION_AGENT_ID]: 'PDF template AI',
  [NOTIFICATION_TEMPLATE_AGENT_ID]: 'Email template AI',
};

/** A job as users see it; the message, context and draft stay on the server. */
export interface AgentJobView {
  id: string;
  agentId: string;
  agentName: string;
  threadId: string;
  title: string;
  target: AgentJob['target'];
  status: AgentJob['status'];
  timing: AgentJob['timing'];
  position?: number;
  estimatedStart?: string;
  estimateTokens: number;
  tokensUsed: number;
  progress?: AgentJob['progress'];
  result?: AgentJob['result'];
  error?: string;
  changedFields?: string[];
  user: { id: string; name: string };
  tenantName?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  expiresAt: string;
}

export interface AgentJobDetail extends AgentJobView {
  draft?: JobDraft;
  liveChanged?: boolean;
}

/** Where a waiting job stands in line. */
export interface LinePlacement {
  position: number;
  estimatedStart: Date;
}

const iso = (date?: Date) => (date ? date.toISOString() : undefined);

export function toJobView(job: AgentJob, placement?: LinePlacement): AgentJobView {
  return {
    id: job.id,
    agentId: job.agentId,
    agentName: AGENT_NAMES[job.agentId] ?? job.agentId,
    threadId: job.threadId,
    title: job.title,
    target: job.target,
    status: job.status,
    timing: job.timing,
    ...(placement && job.status === 'queued'
      ? { position: placement.position, estimatedStart: placement.estimatedStart.toISOString() }
      : {}),
    estimateTokens: job.estimateTokens,
    tokensUsed: job.tokensUsed,
    progress: job.progress,
    result: job.result,
    error: job.error,
    ...(job.draft ? { changedFields: job.draft.changedFields } : {}),
    user: { id: job.user.id, name: job.user.name },
    tenantName: job.tenantName,
    createdAt: iso(job.createdAt),
    startedAt: iso(job.startedAt),
    finishedAt: iso(job.finishedAt),
    expiresAt: iso(job.expiresAt),
  };
}

interface PlacementOptions {
  now: Date;
  settings: QueueSettings;
  /** The key's 5-minute limit; 0 when not set. */
  per5Minutes: number;
  timeZone: string;
  isQuiet: boolean;
}

const FIVE_MINUTES_MS = 5 * 60_000;
// Used for estimates when the key's limit isn't configured.
const DEFAULT_PER_5_MINUTES = 100_000;

/**
 * Each waiting job's place in line and a rough start time: the tokens ahead of it, at the rate background work may
 * use the key, and no earlier than quiet hours for a job that waits for them.
 */
export function placeInLine(line: AgentJob[], options: PlacementOptions): Map<string, LinePlacement> {
  const { now, settings, per5Minutes, timeZone, isQuiet } = options;
  const share = isQuiet ? settings.backgroundShare.quiet : settings.backgroundShare.day;
  const tokensPerMs = (Math.max(share, 0.05) * (per5Minutes || DEFAULT_PER_5_MINUTES)) / FIVE_MINUTES_MS;
  const quietStart = nextQuietStart(now, settings, timeZone);

  const placements = new Map<string, LinePlacement>();
  let tokensAhead = 0;
  let position = 0;
  for (const job of line) {
    if (job.status === 'running') {
      tokensAhead += Math.max(job.estimateTokens - job.tokensUsed, 0);
      continue;
    }

    position += 1;
    const byRate = new Date(now.getTime() + tokensAhead / tokensPerMs);
    const notBefore = job.timing === 'tonight' && quietStart > byRate ? quietStart : byRate;
    placements.set(job.id, { position, estimatedStart: job.runAfter > notBefore ? job.runAfter : notBefore });
    tokensAhead += job.estimateTokens;
  }
  return placements;
}
