/**
 * The only place sign-in state lives. Async even though the in-memory implementation below needs no await, so that a
 * shared store such as Redis can satisfy the same interface and this file is the only one a second replica changes.
 */
/**
 * A shared store could not be reached. Distinct from a miss: a miss means the caller must sign in, this means the
 * caller should try again. Never carries a stored value, so it is safe to log.
 */
export class StoreUnavailableError extends Error {
  constructor() {
    super('The sign-in store is unavailable');
  }
}

/** Sole right to a key, held until released or until its ttl runs out. */
export interface SignInLock {
  release(): Promise<void>;
}

export interface SignInStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlMs: number): Promise<void>;
  delete(key: string): Promise<void>;
  /** Reads and removes in one step, so a key meant to be used once cannot be used twice. */
  take<T>(key: string): Promise<T | undefined>;
  /**
   * Grants sole right to `key` for `ttlMs`, or undefined when another holder has it. The ttl is what stops a
   * holder that dies mid-work from blocking the key forever.
   */
  acquire(key: string, ttlMs: number): Promise<SignInLock | undefined>;
}

export interface MemorySignInStoreOptions {
  /** When full, the entry written longest ago is dropped, so signed-in callers can't grow memory without bound. */
  maxEntries?: number;
  sweepIntervalMs?: number;
  now?: () => number;
}

interface Entry {
  value: unknown;
  expiresAt: number;
}

export function createMemorySignInStore({
  maxEntries = 10_000,
  sweepIntervalMs = 60_000,
  now = Date.now,
}: MemorySignInStoreOptions = {}): SignInStore {
  // Insertion-ordered, and set() re-inserts, so the first key is always the one written longest ago.
  const entries = new Map<string, Entry>();
  // Separate from entries: a lock is not sign-in state and must not count towards maxEntries.
  const locks = new Map<string, number>();
  let lastSweep = now();

  // Swept on write rather than on a timer, so the store schedules nothing and holds nothing open.
  function sweepExpired(at: number): void {
    if (at - lastSweep < sweepIntervalMs) {
      return;
    }
    lastSweep = at;
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= at) {
        entries.delete(key);
      }
    }
  }

  return {
    async get<T>(key: string): Promise<T | undefined> {
      const entry = entries.get(key);
      if (!entry) {
        return undefined;
      }
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        return undefined;
      }
      return entry.value as T;
    },
    async set(key, value, ttlMs) {
      const at = now();
      sweepExpired(at);
      entries.delete(key);
      entries.set(key, { value, expiresAt: at + ttlMs });
      if (entries.size > maxEntries) {
        entries.delete(entries.keys().next().value as string);
      }
    },
    async delete(key) {
      entries.delete(key);
    },
    async take<T>(key: string): Promise<T | undefined> {
      const entry = entries.get(key);
      entries.delete(key);
      return !entry || entry.expiresAt <= now() ? undefined : (entry.value as T);
    },
    async acquire(key, ttlMs) {
      const heldUntil = locks.get(key);
      if (heldUntil !== undefined && heldUntil > now()) {
        return undefined;
      }
      locks.set(key, now() + ttlMs);
      return { release: async () => void locks.delete(key) };
    },
  };
}
