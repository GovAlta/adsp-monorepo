import { InvalidValueError } from '@core-services/core-common';
import { environment } from '../../environments/environment';
import type { QueueSettings } from './types';

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTES_PER_DAY = 24 * 60;

export function defaultQueueSettings(): QueueSettings {
  return {
    paused: false,
    quietHours: { start: environment.AGENT_QUEUE_QUIET_START, end: environment.AGENT_QUEUE_QUIET_END },
    autoQueueTokens: environment.AGENT_QUEUE_AUTO_TOKENS,
    autoQueuePages: environment.AGENT_QUEUE_AUTO_PAGES,
    autoQueueCharacters: environment.AGENT_QUEUE_AUTO_CHARACTERS,
    backgroundShare: { day: environment.AGENT_QUEUE_DAY_SHARE, quiet: environment.AGENT_QUEUE_QUIET_SHARE },
    maxWaitingPerUser: environment.AGENT_QUEUE_MAX_WAITING_PER_USER,
    retentionDays: environment.AGENT_QUEUE_RETENTION_DAYS,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readTime(name: string, value: unknown, fallback: string): string {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'string' || !TIME_PATTERN.test(value)) {
    throw new InvalidValueError(name, 'must be a time such as 19:00.');
  }
  return value;
}

function readNumber(name: string, value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new InvalidValueError(name, `must be a number from ${min} to ${max}.`);
  }
  return value;
}

/** Applies a change to the settings, rejecting values that would stop the queue working. */
export function mergeQueueSettings(current: QueueSettings, update: unknown): QueueSettings {
  if (!isRecord(update)) {
    throw new InvalidValueError('settings', 'must be an object.');
  }
  const quietHours = isRecord(update.quietHours) ? update.quietHours : {};
  const share = isRecord(update.backgroundShare) ? update.backgroundShare : {};

  if (update.paused !== undefined && typeof update.paused !== 'boolean') {
    throw new InvalidValueError('paused', 'must be true or false.');
  }

  return {
    paused: (update.paused as boolean) ?? current.paused,
    quietHours: {
      start: readTime('quietHours.start', quietHours.start, current.quietHours.start),
      end: readTime('quietHours.end', quietHours.end, current.quietHours.end),
    },
    autoQueueTokens: readNumber('autoQueueTokens', update.autoQueueTokens, current.autoQueueTokens, 1000, 10_000_000),
    autoQueuePages: readNumber('autoQueuePages', update.autoQueuePages, current.autoQueuePages, 1, 1000),
    autoQueueCharacters: readNumber(
      'autoQueueCharacters',
      update.autoQueueCharacters,
      current.autoQueueCharacters,
      500,
      10_000_000,
    ),
    backgroundShare: {
      day: readNumber('backgroundShare.day', share.day, current.backgroundShare.day, 0, 1),
      quiet: readNumber('backgroundShare.quiet', share.quiet, current.backgroundShare.quiet, 0, 1),
    },
    maxWaitingPerUser: readNumber('maxWaitingPerUser', update.maxWaitingPerUser, current.maxWaitingPerUser, 1, 100),
    retentionDays: readNumber('retentionDays', update.retentionDays, current.retentionDays, 1, 90),
  };
}

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Minutes since local midnight in the time zone. */
function localMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
}

/** Whether it is quiet hours, which may run past midnight (19:00 to 07:00). */
export function isQuietHours(at: Date, { quietHours }: Pick<QueueSettings, 'quietHours'>, timeZone: string): boolean {
  const now = localMinutes(at, timeZone);
  const start = minutesOf(quietHours.start);
  const end = minutesOf(quietHours.end);
  if (start === end) {
    return false;
  }
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** When quiet hours next start; now when they already have. */
export function nextQuietStart(at: Date, settings: Pick<QueueSettings, 'quietHours'>, timeZone: string): Date {
  if (isQuietHours(at, settings, timeZone)) {
    return at;
  }
  const minutesUntil = (minutesOf(settings.quietHours.start) - localMinutes(at, timeZone) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return new Date(at.getTime() + minutesUntil * 60_000);
}

/** The share of the key's limits background runs may use right now. */
export function backgroundShareAt(at: Date, settings: QueueSettings, timeZone: string): number {
  return isQuietHours(at, settings, timeZone) ? settings.backgroundShare.quiet : settings.backgroundShare.day;
}
