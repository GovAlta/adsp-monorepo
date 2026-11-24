import { setTimeout as delay } from 'timers/promises';
import { getRateLimitRetryAfterMs, isModelRateLimit } from './streamAbort';

/** How long to wait before trying again when MaaS gives no retry time, which it doesn't for its token limit. */
export const CAPACITY_RETRY_MS = 30_000;

interface CapacityWaitOptions {
  abortSignal?: AbortSignal;
  /** Tells the user the run is waiting, and for how long, before the wait starts. */
  onWait: (waitMs: number) => Promise<void>;
  /** Tells the user the run is calling again after a wait. */
  onResume: () => Promise<void>;
  retryMs?: number;
  /** The longest to wait in all before giving up with the limit error; without it, only stopping ends the wait. */
  maxWaitMs?: number;
}

/**
 * Runs a model call and, while the key's rate limit refuses it, waits and calls again. A form build makes many calls in
 * a row, so failing a step for a limit that frees up within minutes would waste the steps already planned. Stopping
 * the work, such as at its deadline, ends the wait.
 */
export async function waitForModelCapacity<T>(
  work: () => Promise<T>,
  { abortSignal, onWait, onResume, retryMs = CAPACITY_RETRY_MS, maxWaitMs }: CapacityWaitOptions,
): Promise<T> {
  let waitedMs = 0;
  for (;;) {
    try {
      return await work();
    } catch (err) {
      if (abortSignal?.aborted || !isModelRateLimit(err)) {
        throw err;
      }

      const waitMs = getRateLimitRetryAfterMs(err) ?? retryMs;
      if (maxWaitMs !== undefined && waitedMs + waitMs > maxWaitMs) {
        throw err;
      }
      waitedMs += waitMs;
      await onWait(waitMs);
      await delay(waitMs, undefined, abortSignal ? { signal: abortSignal } : undefined);
      await onResume();
    }
  }
}
