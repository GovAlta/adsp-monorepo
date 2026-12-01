/**
 * The only place sign-in state lives. In memory, so a restart or a second replica loses every sign-in; a shared store
 * such as Redis would replace this file only.
 */
export interface SignInStore {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T, ttlMs: number): void;
  delete(key: string): void;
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
    get<T>(key: string): T | undefined {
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
    set(key, value, ttlMs) {
      const at = now();
      sweepExpired(at);
      entries.delete(key);
      entries.set(key, { value, expiresAt: at + ttlMs });
      if (entries.size > maxEntries) {
        entries.delete(entries.keys().next().value as string);
      }
    },
    delete(key) {
      entries.delete(key);
    },
  };
}
