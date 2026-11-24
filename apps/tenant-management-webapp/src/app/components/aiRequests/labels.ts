import { AgentJobView, JobResult, JobStatus, JobTargetType } from '@store/agentJobs/model';

/** The agents whose big requests wait in the queue. */
export const QUEUEABLE_AGENTS = [
  { id: 'formGenerationAgent', name: 'Form AI' },
  { id: 'pdfGenerationAgent', name: 'PDF template AI' },
  { id: 'notificationEmailTemplateAgent', name: 'Email template AI' },
];

export const AI_REQUESTS_PATH = '/admin/ai-requests';

const STATUS_LABELS: Record<JobStatus, string> = {
  queued: 'Waiting',
  running: 'Running',
  review: 'Ready to review',
  done: 'Done',
  failed: "Didn't finish",
  cancelled: 'Cancelled',
};

const TARGET_LABELS: Record<JobTargetType, string> = {
  form: 'Form',
  'pdf-template': 'PDF template',
  'notification-template': 'Notification type',
};

const RESOLUTION_LABELS = { applied: 'Done · applied', discarded: 'Done · discarded' };

type StatusOf = Pick<AgentJobView, 'status' | 'timing' | 'position' | 'result'>;

/** The plain-language status shown on a request's badge. */
export function statusLabel({ status, timing, position, result }: StatusOf): string {
  if (status === 'queued') {
    if (timing === 'tonight') {
      return 'Waiting · tonight';
    }
    return position === 1 ? 'Waiting · next in line' : STATUS_LABELS.queued;
  }
  if (status === 'done' && result?.resolution) {
    return RESOLUTION_LABELS[result.resolution];
  }
  return STATUS_LABELS[status];
}

export function targetTypeLabel(type: JobTargetType): string {
  return TARGET_LABELS[type];
}

/** What a request works on, such as "Form · Income Support Application". */
export function targetLabel({ target }: Pick<AgentJobView, 'target'>): string {
  return target.name ? `${TARGET_LABELS[target.type]} · ${target.name}` : TARGET_LABELS[target.type];
}

/** What a finished request made, for alerts: "Income Support Application" or "invoice PDF template". */
export function resultSubject({ target, title }: Pick<AgentJobView, 'target' | 'title'>): string {
  if (!target.name) {
    return title;
  }
  return target.type === 'form' ? target.name : `${target.name} ${TARGET_LABELS[target.type]}`;
}

/** How an alert about a finished request starts, such as "Your form is built". */
export function finishedHeadline({ status, target }: Pick<AgentJobView, 'status' | 'target'>): string {
  if (status === 'failed') {
    return STATUS_LABELS.failed;
  }
  if (status === 'review') {
    return STATUS_LABELS.review;
  }
  return target.type === 'form' ? 'Your form is built' : STATUS_LABELS.done;
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

/** The app notification for a request that just finished. The banner renders HTML, so the names are escaped. */
export function finishedNoticeMessage(job: AgentJobView): string {
  return `${finishedHeadline(job)} — ${escapeHtml(resultSubject(job))}`;
}

export function formatTokens(tokens: number): string {
  return tokens.toLocaleString('en-CA');
}

/** Tokens rounded to thousands, such as "260k". */
export function formatShortTokens(tokens: number): string {
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens);
}

/** The AI tokens of a request: what it used, or the estimate while it waits; `unit` follows the number. */
export function tokensLabel({ status, tokensUsed, estimateTokens }: AgentJobView, unit = ''): string {
  if (status === 'queued') {
    return `~${formatTokens(estimateTokens)}${unit} est.`;
  }
  return `${formatTokens(tokensUsed)}${unit}${status === 'running' ? ' so far' : ''}`;
}

/** A time of day, such as "3:12 PM". */
export function formatClockTime(value: string | Date): string {
  return new Date(value).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** A quiet hours bound given as 'HH:mm', such as "7:00 PM". */
export function formatQuietTime(value: string): string {
  const [hours, minutes] = value.split(':').map(Number);
  const suffix = hours < 12 ? 'AM' : 'PM';
  return `${hours % 12 || 12}:${String(minutes || 0).padStart(2, '0')} ${suffix}`;
}

const DAY_MS = 86_400_000;

function daysBefore(value: Date, now: Date): number {
  const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((startOfDay(now) - startOfDay(value)) / DAY_MS);
}

/** A date without the year, such as "Nov 21". */
export function formatDate(value: string | Date): string {
  return new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** When something happened, relative to today: "Today 3:12 PM", "Yesterday 4:58 PM", or "Nov 21". */
export function formatWhen(value: string, now = new Date()): string {
  const date = new Date(value);
  const daysAgo = daysBefore(date, now);
  if (daysAgo === 0) {
    return `Today ${formatClockTime(date)}`;
  }
  if (daysAgo === 1) {
    return `Yesterday ${formatClockTime(date)}`;
  }
  return formatDate(date);
}

export function requestPath(jobId: string): string {
  return `${AI_REQUESTS_PATH}/${encodeURIComponent(jobId)}`;
}

/** When a request ran ("ran 1:58 AM – 2:05 AM"), since when it runs, or when it was sent while it waits. */
export function runTimeLabel({ createdAt, startedAt, finishedAt }: AgentJobView): string {
  if (!startedAt) {
    return `sent ${formatWhen(createdAt)}`;
  }
  return finishedAt
    ? `ran ${formatClockTime(startedAt)} – ${formatClockTime(finishedAt)}`
    : `running since ${formatClockTime(startedAt)}`;
}

/**
 * Where the form or template of a request is edited. An email template's ID is `${notificationTypeId}:${event}`; its
 * link opens that event's templates on the notification type.
 */
export function targetEditorPath({ type, id }: AgentJobView['target']): string {
  switch (type) {
    case 'form':
      return `/admin/services/form/edit/${encodeURIComponent(id)}`;
    case 'pdf-template':
      return `/admin/services/pdf/edit/${encodeURIComponent(id)}`;
    case 'notification-template':
      return `/admin/services/notification/types/${encodeURIComponent(id.split(':')[0])}?template=${encodeURIComponent(id)}`;
  }
}

/** Who applied or discarded a request's draft, to follow what they did: " by you", " by Jane Smith", or nothing. */
export function resolvedByLabel(resolvedBy: JobResult['resolvedBy'], currentUserId?: string): string {
  if (!resolvedBy) {
    return '';
  }
  return resolvedBy.id === currentUserId ? ' by you' : ` by ${resolvedBy.name}`;
}

/** The header's count of the user's requests, such as "1 running · 2 ready"; empty when nothing is. */
export function countsLabel(counts: Partial<Record<JobStatus, number>>): string {
  const running = counts.running ?? 0;
  const ready = counts.review ?? 0;
  return [running && `${running} running`, ready && `${ready} ready`].filter(Boolean).join(' · ');
}

/** The line under a request's status: when it may start, how far it got, or why it didn't finish. */
export function statusDetail(job: AgentJobView, quietStart?: string): string | undefined {
  switch (job.status) {
    case 'queued':
      if (job.timing === 'tonight') {
        return quietStart ? `Starts after ${formatQuietTime(quietStart)}` : 'Starts in quiet hours';
      }
      return job.estimatedStart ? `Likely starts around ${formatClockTime(job.estimatedStart)}` : undefined;
    case 'running':
      return job.progress?.message ?? (job.startedAt ? `Started ${formatClockTime(job.startedAt)}` : undefined);
    case 'review':
      return job.finishedAt ? `Finished ${formatClockTime(job.finishedAt)}` : undefined;
    case 'failed':
      return job.error;
    default:
      return undefined;
  }
}

/** How much of a running request is done, in percent; undefined when the agent doesn't report it. */
export function progressPercent(job: AgentJobView): number | undefined {
  const { total, saved } = job.progress ?? {};
  return total ? Math.min(100, Math.round(((saved ?? 0) / total) * 100)) : undefined;
}
