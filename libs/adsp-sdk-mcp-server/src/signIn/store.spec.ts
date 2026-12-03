import { createMemorySignInStore } from './store';

describe('createMemorySignInStore', () => {
  let now: number;
  const clock = () => now;

  beforeEach(() => {
    now = 1_000_000;
  });

  it('returns what was set until it expires', async () => {
    const store = createMemorySignInStore({ now: clock });
    await store.set('key', { value: 1 }, 1000);

    const before = await store.get('key');
    now += 1000;
    const after = await store.get('key');

    expect([before, after]).toEqual([{ value: 1 }, undefined]);
  });

  it('deletes an entry', async () => {
    const store = createMemorySignInStore({ now: clock });
    await store.set('key', 'value', 1000);

    await store.delete('key');

    await expect(store.get('key')).resolves.toBeUndefined();
  });

  it('takes an entry, returning it and leaving nothing behind', async () => {
    const store = createMemorySignInStore({ now: clock });
    await store.set('pending:state-1', { callerSub: 'user-1' }, 1000);

    const taken = await store.take('pending:state-1');

    expect([taken, await store.get('pending:state-1')]).toEqual([{ callerSub: 'user-1' }, undefined]);
  });

  it('gives a taken entry to exactly one of two concurrent callers, so a state is used once', async () => {
    const store = createMemorySignInStore({ now: clock });
    await store.set('pending:state-1', 'the-pending-sign-in', 1000);

    const both = await Promise.all([store.take('pending:state-1'), store.take('pending:state-1')]);

    expect(both.filter((value) => value !== undefined)).toEqual(['the-pending-sign-in']);
  });

  it('drops the entry written longest ago when full', async () => {
    const store = createMemorySignInStore({ now: clock, maxEntries: 2 });
    await store.set('a', 'a', 1000);
    await store.set('b', 'b', 1000);
    await store.set('a', 'a again', 1000);

    await store.set('c', 'c', 1000);

    await expect(Promise.all(['a', 'b', 'c'].map((key) => store.get(key)))).resolves.toEqual([
      'a again',
      undefined,
      'c',
    ]);
  });

  it('sweeps expired entries on a later write, so they stop counting towards the cap', async () => {
    const store = createMemorySignInStore({ now: clock, maxEntries: 2, sweepIntervalMs: 100 });
    await store.set('long', 'long', 10_000);
    await store.set('short', 'short', 10);
    now += 100;

    await store.set('new', 'new', 10_000);

    await expect(Promise.all(['long', 'new'].map((key) => store.get(key)))).resolves.toEqual(['long', 'new']);
  });

  it('resolves every operation, so a networked store can implement the same interface', async () => {
    const store = createMemorySignInStore({ now: clock });

    const written = store.set('key', { value: 1 }, 1000);
    await written;
    const read = store.get('key');
    const removed = store.delete('key');

    const thenables = [written, read, removed].map((result) => typeof result.then);
    expect(thenables).toEqual(['function', 'function', 'function']);
    await Promise.all([read, removed]);
  });

  it('schedules no timer', async () => {
    const setIntervalSpy = jest.spyOn(global, 'setInterval');
    const setTimeoutSpy = jest.spyOn(global, 'setTimeout');

    await createMemorySignInStore().set('key', 'value', 1000);

    expect([setIntervalSpy, setTimeoutSpy].map((spy) => spy.mock.calls.length)).toEqual([0, 0]);
    jest.restoreAllMocks();
  });
});
