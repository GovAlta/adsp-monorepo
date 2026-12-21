import { customRange, DEFAULT_PRESET, presetRange, RANGE_PRESETS, YEAR_RANGE } from './timeRange';

const HOUR = 3_600_000;
const span = ({ occurredFrom, occurredTo }: { occurredFrom: string; occurredTo: string }) =>
  Date.parse(occurredTo) - Date.parse(occurredFrom);

describe('time ranges', () => {
  it('defaults to the last 12 hours and offers the agreed presets', () => {
    expect(DEFAULT_PRESET).toBe('12h');
    expect(RANGE_PRESETS.map((p) => p.value)).toEqual(['12h', '24h', '7d', '30d', 'custom']);
  });

  it.each([
    ['12h', 12],
    ['24h', 24],
    ['7d', 168],
    ['30d', 720],
  ] as const)('ends a %s preset now', (preset, hours) => {
    const now = new Date('2026-12-15T20:00:00.000Z');

    const range = presetRange(preset, now);

    expect(range.occurredTo).toBe(now.toISOString());
    expect(span(range)).toBe(hours * HOUR);
  });

  it('includes the whole end day of a custom range', () => {
    const result = customRange('2026-12-15', '2026-12-15');

    expect(result).toEqual({
      range: {
        occurredFrom: new Date('2026-12-15T00:00:00').toISOString(),
        occurredTo: new Date('2026-12-15T23:59:59.999').toISOString(),
      },
    });
  });

  it('accepts 31 calendar days', () => {
    expect(customRange('2026-11-01', '2026-12-01')).toHaveProperty('range');
  });

  it.each([
    ['a missing date', '', '2026-12-15'],
    ['an end before the start', '2026-12-15', '2026-12-14'],
    ['more than 31 days', '2026-11-01', '2026-12-02'],
  ])('refuses %s', (_case, from, to) => {
    expect(customRange(from, to)).toEqual({ error: expect.any(String) });
  });

  describe('with the 12-month limit', () => {
    it('offers the last 90 days and the last 12 months before custom dates', () => {
      expect(YEAR_RANGE.presets.map((p) => p.value)).toEqual(['12h', '24h', '7d', '30d', '90d', '12m', 'custom']);
    });

    it('ends the 90-day preset now, 90 days back', () => {
      const now = new Date('2026-12-15T20:00:00.000Z');

      expect(span(presetRange('90d', now))).toBe(90 * 24 * HOUR);
    });

    it('ends the 12-month preset now, a year back', () => {
      const now = new Date('2026-12-15T20:00:00.000Z');

      expect(span(presetRange('12m', now))).toBe(365 * 24 * HOUR);
    });

    it('accepts a custom range of 12 months, end day included', () => {
      expect(customRange('2025-12-17', '2026-12-17', YEAR_RANGE)).toHaveProperty('range');
    });

    it('refuses a custom range longer than 12 months and says so', () => {
      expect(customRange('2025-12-16', '2026-12-17', YEAR_RANGE)).toEqual({
        error: 'Choose a range of 12 months or less.',
      });
    });
  });
});
