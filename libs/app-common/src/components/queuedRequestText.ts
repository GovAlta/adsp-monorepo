import { QueuedRequest, QueuedRequestStatus, QueuedRequestStep, RequestSize } from '../types/agent';

const HOURS_PER_HALF_DAY = 12;
const NOON = 12;

/** A time of day as people read it: 3:40 PM. Formatted by hand so it reads the same in every browser. */
export function formatClockTime(date: Date): string {
  const hours = date.getHours();
  const hour = hours % HOURS_PER_HALF_DAY || HOURS_PER_HALF_DAY;
  const minutes = `${date.getMinutes()}`.padStart(2, '0');
  return `${hour}:${minutes} ${hours < NOON ? 'AM' : 'PM'}`;
}

function parseDate(value: string | undefined): Date | undefined {
  const date = value ? new Date(value) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : undefined;
}

function isSameDay(first: Date, second: Date): boolean {
  return first.toDateString() === second.toDateString();
}

/** When a chat last changed: "Today 2:05 AM", "Yesterday 3:22 PM", or "Nov 20" for older ones. */
export function describeChatDate(updatedAt: string, now = new Date()): string {
  const date = parseDate(updatedAt);
  if (!date) {
    return '';
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(date, now)) {
    return `Today ${formatClockTime(date)}`;
  }
  if (isSameDay(date, yesterday)) {
    return `Yesterday ${formatClockTime(date)}`;
  }
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Whether agent-service will put a message in the queue instead of answering it now. */
export function isQueuedRequestSize(size: RequestSize | undefined): boolean {
  return size?.size === 'big' && size.queueable;
}

export const QUEUE_EXPLANATION =
  "The AI service gives everyone 100,000 tokens every 5 minutes, so this runs in the background where it won't slow anyone down.";

export const QUIET_HOURS_DESCRIPTION = '7 PM – 7 AM, when the AI service is free';

/** About when a request waiting for room starts: "Likely starts around 3:40 PM", or its place in line. */
export function describeSoonStart({ estimatedStart, position }: QueuedRequest): string | undefined {
  const start = parseDate(estimatedStart);
  if (start) {
    return `Likely starts around ${formatClockTime(start)}`;
  }
  return position ? `#${position} in line` : undefined;
}

const FINISHED_STATUS_TEXT: Partial<Record<QueuedRequestStatus, string>> = {
  review: 'Ready to review',
  done: 'Done',
  cancelled: 'Cancelled',
};

/** One line about a request that has finished: "Ready to review", "Done", or why it didn't finish. */
export function describeFinishedRequest({ status, error }: QueuedRequest): string {
  if (status === 'failed') {
    return error ? `Didn't finish: ${error}` : "Didn't finish";
  }
  return FINISHED_STATUS_TEXT[status] ?? '';
}

/** When a running request started: "Started 3:41 PM". */
export function describeStarted({ startedAt }: QueuedRequest): string | undefined {
  const started = parseDate(startedAt);
  return started ? `Started ${formatClockTime(started)}` : undefined;
}

// Steps still to come beyond these are summed up, so a long build doesn't fill the chat.
const VISIBLE_PENDING_STEPS = 2;

/** The steps of a running request worth listing: every step reached so far, the next few, and how many more follow. */
export function summarizeSteps(steps: QueuedRequestStep[]): { shown: QueuedRequestStep[]; more: number } {
  const reached = steps.filter((step) => step.status !== 'pending');
  const pending = steps.filter((step) => step.status === 'pending');
  return {
    shown: [...reached, ...pending.slice(0, VISIBLE_PENDING_STEPS)],
    more: Math.max(0, pending.length - VISIBLE_PENDING_STEPS),
  };
}

/** How much of a running request is done, as a whole percentage; undefined while the total is not known. */
export function progressPercent({ progress }: QueuedRequest): number | undefined {
  if (!progress?.total) {
    return undefined;
  }
  return Math.min(100, Math.round(((progress.saved ?? 0) / progress.total) * 100));
}
