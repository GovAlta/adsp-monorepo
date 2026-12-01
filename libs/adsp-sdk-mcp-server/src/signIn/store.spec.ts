import { createMemorySignInStore } from './store';

describe('createMemorySignInStore', () => {
  let now: number;
  const clock = () => now;

  beforeEach(() => {
    now = 1_000_000;
  });

  it('returns what was set until it expires', () => {
    const store = createMemorySignInStore({ now: clock });
    store.set('key', { value: 1 }, 1000);

    const before = store.get('key');
    now += 1000;
    const after = store.get('key');

    expect([before, after]).toEqual([{ value: 1 }, undefined]);
  });

  it('deletes an entry', () => {
    const store = createMemorySignInStore({ now: clock });
    store.set('key', 'value', 1000);

    store.delete('key');

    expect(store.get('key')).toBeUndefined();
  });

  it('drops the entry written longest ago when full', () => {
    const store = createMemorySignInStore({ now: clock, maxEntries: 2 });
    store.set('a', 'a', 1000);
    store.set('b', 'b', 1000);
    store.set('a', 'a again', 1000);

    store.set('c', 'c', 1000);

    expect(['a', 'b', 'c'].map((key) => store.get(key))).toEqual(['a again', undefined, 'c']);
  });

  it('sweeps expired entries on a later write, so they stop counting towards the cap', () => {
    const store = createMemorySignInStore({ now: clock, maxEntries: 2, sweepIntervalMs: 100 });
    store.set('long', 'long', 10_000);
    store.set('short', 'short', 10);
    now += 100;

    store.set('new', 'new', 10_000);

    expect(['long', 'new'].map((key) => store.get(key))).toEqual(['long', 'new']);
  });

  it('schedules no timer', () => {
    const setIntervalSpy = jest.spyOn(global, 'setInterval');
    const setTimeoutSpy = jest.spyOn(global, 'setTimeout');

    createMemorySignInStore().set('key', 'value', 1000);

    expect([setIntervalSpy, setTimeoutSpy].map((spy) => spy.mock.calls.length)).toEqual([0, 0]);
    jest.restoreAllMocks();
  });
});
