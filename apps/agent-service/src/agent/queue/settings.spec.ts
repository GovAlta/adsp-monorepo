import { BackgroundPacer } from './pacer';
import { defaultQueueSettings, isQuietHours, mergeQueueSettings, nextQuietStart } from './settings';

const timeZone = 'America/Edmonton';
// 2026-11-24 is in Mountain Standard Time, UTC-7.
const at = (localTime: string) => new Date(`2026-11-24T${localTime}:00-07:00`);
const quietSettings = { quietHours: { start: '19:00', end: '07:00' } };

describe('quiet hours', () => {
  it('runs past midnight', () => {
    expect(isQuietHours(at('18:59'), quietSettings, timeZone)).toBe(false);
    expect(isQuietHours(at('19:00'), quietSettings, timeZone)).toBe(true);
    expect(isQuietHours(at('02:30'), quietSettings, timeZone)).toBe(true);
    expect(isQuietHours(at('07:00'), quietSettings, timeZone)).toBe(false);
  });

  it('knows when they next start', () => {
    expect(nextQuietStart(at('15:30'), quietSettings, timeZone)).toEqual(at('19:00'));
    expect(nextQuietStart(at('20:00'), quietSettings, timeZone)).toEqual(at('20:00'));
  });
});

describe('mergeQueueSettings', () => {
  it('changes only what is given', () => {
    const merged = mergeQueueSettings(defaultQueueSettings(), { paused: true, backgroundShare: { day: 0.5 } });

    expect(merged).toMatchObject({ paused: true, backgroundShare: { day: 0.5, quiet: 0.9 }, retentionDays: 14 });
  });

  it.each([
    [{ quietHours: { start: '25:00' } }, 'quietHours.start'],
    [{ backgroundShare: { quiet: -0.1 } }, 'backgroundShare.quiet'],
    [{ retentionDays: 0 }, 'retentionDays'],
    [{ paused: 'yes' }, 'paused'],
  ])('rejects %j', (update, field) => {
    expect(() => mergeQueueSettings(defaultQueueSettings(), update)).toThrow(field);
  });
});

describe('BackgroundPacer', () => {
  const pacerAt = (time: Date, last5Minutes: number, settings = defaultQueueSettings()) =>
    new BackgroundPacer({
      ledger: { limits: { per5Minutes: 100_000 }, recentTokens: async () => ({ last5Minutes }) },
      getSettings: () => settings,
      timeZone,
      checkMs: 5,
      now: () => time.getTime(),
    });

  it('lets background work use only the daytime share of the key', async () => {
    expect(await pacerAt(at('10:00'), 29_000).hasRoom()).toBe(true);
    expect(await pacerAt(at('10:00'), 31_000).hasRoom()).toBe(false);
  });

  it('lets background work use most of the key in quiet hours', async () => {
    expect(await pacerAt(at('23:00'), 85_000).hasRoom()).toBe(true);
  });

  it('gives background work no room while the queue is paused', async () => {
    expect(await pacerAt(at('23:00'), 0, { ...defaultQueueSettings(), paused: true }).hasRoom()).toBe(false);
  });

  it('tells a waiting run when it waits and when it carries on', async () => {
    let used = 50_000;
    const pacer = new BackgroundPacer({
      ledger: { limits: { per5Minutes: 100_000 }, recentTokens: async () => ({ last5Minutes: used }) },
      getSettings: defaultQueueSettings,
      timeZone,
      checkMs: 5,
      now: () => at('10:00').getTime(),
    });
    const listener = { onWait: jest.fn(), onResume: jest.fn() };

    const waiting = pacer.waitForRoom(undefined, listener);
    await new Promise((resolve) => setTimeout(resolve, 20));
    used = 10_000;
    await waiting;

    expect(listener.onWait).toHaveBeenCalledTimes(1);
    expect(listener.onResume).toHaveBeenCalledTimes(1);
  });
});
