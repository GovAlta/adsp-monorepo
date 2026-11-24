import type { LanguageModelV3, LanguageModelV3CallOptions } from '@ai-sdk/provider';
import { AsyncLocalStorage } from 'async_hooks';
import { setTimeout as delay } from 'timers/promises';
import type { UsageLedger } from '../usage/ledger';
import { backgroundShareAt } from './settings';
import type { QueueSettings } from './types';

export const PACE_CHECK_MS = 10_000;

/** Hears when background work starts waiting for room on the key, and when it carries on. */
export interface PaceListener {
  onWait(): void;
  onResume(): void;
}

interface PacerOptions {
  ledger: Pick<UsageLedger, 'limits' | 'recentTokens'>;
  getSettings: () => QueueSettings;
  timeZone: string;
  checkMs?: number;
  now?: () => number;
}

/**
 * Keeps background work to the spare room on the shared model key, so people chatting live come first. Background
 * model calls only go ahead while the key's usage over the last 5 minutes, the window MaaS limits, is below the
 * background share of the limit: by default 30% in the day and 90% in quiet hours.
 */
export class BackgroundPacer {
  private readonly checkMs: number;
  private readonly now: () => number;

  constructor(private readonly options: PacerOptions) {
    this.checkMs = options.checkMs ?? PACE_CHECK_MS;
    this.now = options.now ?? Date.now;
  }

  async hasRoom(): Promise<boolean> {
    const settings = this.options.getSettings();
    if (settings.paused) {
      return false;
    }

    const { per5Minutes } = this.options.ledger.limits;
    if (!per5Minutes) {
      return true;
    }

    const share = backgroundShareAt(new Date(this.now()), settings, this.options.timeZone);
    const { last5Minutes } = await this.options.ledger.recentTokens();
    return last5Minutes < per5Minutes * share;
  }

  /** Resolves once there is room, telling the listener if it had to wait; rejects when the signal aborts. */
  async waitForRoom(signal?: AbortSignal, listener?: PaceListener): Promise<void> {
    let waited = false;
    while (!(await this.hasRoom())) {
      if (!waited) {
        waited = true;
        listener?.onWait();
      }
      await delay(this.checkMs, undefined, signal ? { signal } : undefined);
    }
    if (waited) {
      listener?.onResume();
    }
  }
}

let currentPacer: BackgroundPacer | undefined;

export function setBackgroundPacer(pacer: BackgroundPacer | undefined): void {
  currentPacer = pacer;
}

const backgroundWork = new AsyncLocalStorage<{ listener?: PaceListener }>();

/** Runs work as background work: each model call it makes first waits for room on the key. */
export function runAsBackgroundWork<T>(listener: PaceListener | undefined, work: () => T): T {
  return backgroundWork.run({ listener }, work);
}

export function isBackgroundWork(): boolean {
  return backgroundWork.getStore() !== undefined;
}

async function paceBackgroundCall(options: LanguageModelV3CallOptions): Promise<void> {
  const work = backgroundWork.getStore();
  if (work && currentPacer) {
    await currentPacer.waitForRoom(options.abortSignal, work.listener);
  }
}

/** Makes background work wait for room on the key before each model call; live calls are untouched. */
export function withBackgroundPacing<T extends LanguageModelV3>(model: T): T {
  return new Proxy(model, {
    get(target, property, receiver) {
      if (property === 'doGenerate') {
        return async (options: LanguageModelV3CallOptions) => {
          await paceBackgroundCall(options);
          return target.doGenerate(options);
        };
      }
      if (property === 'doStream') {
        return async (options: LanguageModelV3CallOptions) => {
          await paceBackgroundCall(options);
          return target.doStream(options);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
}
