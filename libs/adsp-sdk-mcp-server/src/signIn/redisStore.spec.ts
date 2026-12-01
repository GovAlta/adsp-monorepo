import { createFakeRedis, FakeRedis } from '../fixtures/redisTestKit';
import { createRedisSignInClient, createRedisSignInStore } from './redisStore';
import { StoreUnavailableError } from './store';

describe('createRedisSignInStore', () => {
  let now: number;
  const clock = () => now;
  let redis: FakeRedis;

  beforeEach(() => {
    now = 1_000_000;
    redis = createFakeRedis({ now: clock });
  });

  it('returns what was set until it expires', async () => {
    const store = createRedisSignInStore({ client: redis });
    await store.set('token:core:user-1', { accessToken: 'abc' }, 1000);

    const before = await store.get('token:core:user-1');
    now += 1000;
    const after = await store.get('token:core:user-1');

    expect([before, after]).toEqual([{ accessToken: 'abc' }, undefined]);
  });

  it('returns undefined for a key it never held', async () => {
    const store = createRedisSignInStore({ client: redis });

    await expect(store.get('pending:nothing')).resolves.toBeUndefined();
  });

  it('gives Redis the ttl to expire on, so entries need no sweeping', async () => {
    const store = createRedisSignInStore({ client: redis });

    await store.set('pending:state-1', 'value', 600_000);

    expect([...redis.held.values()][0].expiresAt).toBe(now + 600_000);
  });

  it('deletes an entry', async () => {
    const store = createRedisSignInStore({ client: redis });
    await store.set('token:core:user-1', 'value', 1000);

    await store.delete('token:core:user-1');

    await expect(store.get('token:core:user-1')).resolves.toBeUndefined();
  });

  it('takes an entry, returning it and leaving nothing behind', async () => {
    const store = createRedisSignInStore({ client: redis });
    await store.set('pending:state-1', { callerSub: 'user-1' }, 1000);

    const taken = await store.take('pending:state-1');

    expect([taken, await store.get('pending:state-1')]).toEqual([{ callerSub: 'user-1' }, undefined]);
  });

  it('gives a taken entry to exactly one of two concurrent callers, so a state is used once', async () => {
    const store = createRedisSignInStore({ client: redis });
    await store.set('pending:state-1', 'the-pending-sign-in', 1000);

    const both = await Promise.all([store.take('pending:state-1'), store.take('pending:state-1')]);

    expect(both.filter((value) => value !== undefined)).toEqual(['the-pending-sign-in']);
  });

  it('prefixes every key, so one Redis can hold more than this store', async () => {
    const store = createRedisSignInStore({ client: redis, keyPrefix: 'mcp:signin:' });

    await store.set('pending:state-1', 'value', 1000);

    expect([...redis.held.keys()]).toEqual(['mcp:signin:pending:state-1']);
  });

  it('grants the lock to one caller and refuses the next, so one replica refreshes at a time', async () => {
    const store = createRedisSignInStore({ client: redis });

    const first = await store.acquire('lock:refresh:token:core:user-1', 15_000);
    const second = await store.acquire('lock:refresh:token:core:user-1', 15_000);

    expect([first === undefined, second === undefined]).toEqual([false, true]);
  });

  it('frees the lock on release, so the next refresh is not blocked until the ttl runs out', async () => {
    const store = createRedisSignInStore({ client: redis });
    const held = await store.acquire('lock:refresh:token:core:user-1', 15_000);

    await held?.release();

    await expect(store.acquire('lock:refresh:token:core:user-1', 15_000)).resolves.toBeDefined();
  });

  it('releases only its own lock, so a replica that expired does not unlock the one that took over', async () => {
    const store = createRedisSignInStore({ client: redis });
    const expired = await store.acquire('lock:refresh:token:core:user-1', 1000);
    now += 1000;
    const takenOver = await store.acquire('lock:refresh:token:core:user-1', 15_000);

    await expired?.release();

    // The late release must not have freed the key: the new holder still has it.
    expect([takenOver === undefined, await store.acquire('lock:refresh:token:core:user-1', 15_000)]).toEqual([
      false,
      undefined,
    ]);
  });

  it('reports a failed command as the store being unavailable, not as a missing entry', async () => {
    const failing = createFakeRedis({ now: clock, failWith: new Error('SocketClosedUnexpectedlyError') });
    const store = createRedisSignInStore({ client: failing });

    await expect(store.get('token:core:user-1')).rejects.toBeInstanceOf(StoreUnavailableError);
  });

  it('never puts a token in the message of the error it reports', async () => {
    const failing = createFakeRedis({ now: clock, failWith: new Error('connection lost') });
    const store = createRedisSignInStore({ client: failing });

    const err = await store.set('token:core:user-1', { accessToken: 'super-secret' }, 1000).catch((e) => e);

    expect(`${(err as Error).message}${(err as Error).stack}`).not.toContain('super-secret');
  });
});

describe('createRedisSignInClient', () => {
  it('logs that the store is unreachable once, not on every reconnect attempt', async () => {
    const logged: string[] = [];
    const redis = createRedisSignInClient({ url: 'redis://127.0.0.1:1', log: (message) => logged.push(message) });
    redis.connect();

    // Long enough for several reconnect attempts at the capped backoff.
    await new Promise((resolveWaited) => setTimeout(resolveWaited, 600));

    try {
      expect(logged).toEqual(['The sign-in store is unreachable; tools needing a sign-in will ask callers to retry.']);
    } finally {
      await redis.close();
    }
  });

  // Fails on jest's own timeout if the command queues instead of rejecting, which is the behaviour being pinned.
  it('rejects a command rather than waiting when Redis is unreachable', async () => {
    const redis = createRedisSignInClient({ url: 'redis://127.0.0.1:1' });
    const store = createRedisSignInStore({ client: redis.client });
    redis.connect();

    try {
      await expect(store.get('token:core:user-1')).rejects.toBeInstanceOf(StoreUnavailableError);
    } finally {
      await redis.close();
    }
  });
});
