import { RedisSignInClient } from '../signIn/redisStore';

export interface FakeRedisOptions {
  now?: () => number;
  /** Makes every command reject, standing in for an unreachable or failing server. */
  failWith?: Error;
}

export interface FakeRedis extends RedisSignInClient {
  /** What the server holds, so a test can assert on the TTL Redis was actually given. */
  readonly held: Map<string, { value: string; expiresAt: number }>;
  readonly commands: string[];
}

/**
 * An in-process stand-in for Redis implementing only the commands the sign-in store issues, with real expiry
 * semantics against an injectable clock. Mirrors authTestKit: a working fake, not a jest mock.
 */
export function createFakeRedis({ now = Date.now, failWith }: FakeRedisOptions = {}): FakeRedis {
  const held = new Map<string, { value: string; expiresAt: number }>();
  const commands: string[] = [];

  function live(key: string): string | null {
    const entry = held.get(key);
    if (!entry) {
      return null;
    }
    if (entry.expiresAt <= now()) {
      held.delete(key);
      return null;
    }
    return entry.value;
  }

  async function record<T>(command: string, produce: () => T): Promise<T> {
    commands.push(command);
    if (failWith) {
      throw failWith;
    }
    return produce();
  }

  return {
    held,
    commands,
    get: (key) => record(`GET ${key}`, () => live(key)),
    set: (key, value, options) =>
      record(`SET ${key}`, () => {
        if (options.condition === 'NX' && live(key) !== null) {
          return null;
        }
        held.set(key, { value, expiresAt: now() + options.expiration.value });
        return 'OK';
      }),
    // Only the release script is ever evaluated: compare the held value, delete only on a match.
    eval: (_script, { keys, arguments: args }) =>
      record(`EVAL ${keys[0]}`, () => {
        if (live(keys[0]) !== args[0]) {
          return 0;
        }
        held.delete(keys[0]);
        return 1;
      }),
    del: (key) => record(`DEL ${key}`, () => (held.delete(key) ? 1 : 0)),
    getDel: (key) =>
      record(`GETDEL ${key}`, () => {
        const value = live(key);
        held.delete(key);
        return value;
      }),
  };
}
