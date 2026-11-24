import type { LanguageModelV3, LanguageModelV3CallOptions } from '@ai-sdk/provider';
import { AsyncLocalStorage } from 'async_hooks';
import { waitForModelCapacity } from './modelCapacity';

/**
 * The longest a reply waits in all for the key's limit: one five-minute MaaS window and a little more, after which the
 * reply ends with the limit message rather than waiting on a key something else keeps busy.
 */
export const RATE_LIMIT_MAX_WAIT_MS = 6 * 60_000;

/** Tells whoever is waiting on a reply that its model call is waiting for the key's limit, and when it carries on. */
export interface ModelWaitListener {
  onWait(waitMs: number): void;
  onResume(): void;
}

// Each message gets a slot, filled once the reply it is for is known, the way its usage context names the agent.
const storage = new AsyncLocalStorage<{ listener?: ModelWaitListener }>();

/** Runs work, and every model call it makes, so that a listener set while it runs hears about waits for the limit. */
export function runWithModelWaits<T>(work: () => T): T {
  return storage.run({}, work);
}

/** Names who hears about waits for the key's limit in the work in progress. Does nothing outside runWithModelWaits. */
export function setModelWaitListener(listener: ModelWaitListener): void {
  const slot = storage.getStore();
  if (slot) {
    slot.listener = listener;
  }
}

function notify(event: (listener: ModelWaitListener) => void): Promise<void> {
  const listener = storage.getStore()?.listener;
  if (listener) {
    event(listener);
  }
  return Promise.resolve();
}

/**
 * Makes a model wait and call again while the key's token limit refuses it, instead of failing. The limit refuses a
 * call before any reply is streamed, so a refused stream call is retried as a whole. The listener of the work making
 * the call is told while it waits.
 */
export function withRateLimitWait<T extends LanguageModelV3>(
  model: T,
  { maxWaitMs = RATE_LIMIT_MAX_WAIT_MS, retryMs }: { maxWaitMs?: number; retryMs?: number } = {},
): T {
  const waitFor = <R>(options: LanguageModelV3CallOptions, call: () => PromiseLike<R>) =>
    waitForModelCapacity(() => Promise.resolve(call()), {
      abortSignal: options.abortSignal,
      maxWaitMs,
      retryMs,
      onWait: (waitMs) => notify((listener) => listener.onWait(waitMs)),
      onResume: () => notify((listener) => listener.onResume()),
    });

  return new Proxy(model, {
    get(target, property, receiver) {
      if (property === 'doGenerate') {
        return (options: LanguageModelV3CallOptions) => waitFor(options, () => target.doGenerate(options));
      }
      if (property === 'doStream') {
        return (options: LanguageModelV3CallOptions) => waitFor(options, () => target.doStream(options));
      }
      return Reflect.get(target, property, receiver);
    },
  });
}
