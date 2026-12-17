import type { AuditTimeRange } from './types';

export type RangePreset = '12h' | '24h' | '7d' | '30d' | 'custom';

export const RANGE_PRESETS: Array<{ value: RangePreset; label: string }> = [
  { value: '12h', label: 'Last 12 hours' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'custom', label: 'Custom dates' },
];

export const DEFAULT_PRESET: Exclude<RangePreset, 'custom'> = '12h';

const HOUR_MS = 3_600_000;
const MAX_RANGE_MS = 31 * 24 * HOUR_MS;
const PRESET_HOURS: Record<Exclude<RangePreset, 'custom'>, number> = { '12h': 12, '24h': 24, '7d': 168, '30d': 720 };

export function presetRange(preset: Exclude<RangePreset, 'custom'>, now = new Date()): AuditTimeRange {
  return {
    occurredFrom: new Date(now.getTime() - PRESET_HOURS[preset] * HOUR_MS).toISOString(),
    occurredTo: now.toISOString(),
  };
}

// Dates are yyyy-mm-dd in the user's time zone, and the end date counts in full.
export function customRange(from: string, to: string): { range: AuditTimeRange } | { error: string } {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T23:59:59.999`);
  if (!from || !to || isNaN(start.getTime()) || isNaN(end.getTime())) {
    return { error: 'Choose a start and an end date.' };
  }
  if (start > end) {
    return { error: 'The start date must be on or before the end date.' };
  }
  if (end.getTime() - start.getTime() > MAX_RANGE_MS) {
    return { error: 'Choose a range of 31 days or less.' };
  }
  return { range: { occurredFrom: start.toISOString(), occurredTo: end.toISOString() } };
}

// A custom range's error shows only once both dates are entered.
export function selectRange(
  preset: RangePreset,
  rangeEnd: number,
  from: string,
  to: string,
): { range?: AuditTimeRange; error?: string } {
  if (preset !== 'custom') return { range: presetRange(preset, new Date(rangeEnd)) };
  const custom = customRange(from, to);
  return 'range' in custom ? custom : { error: from && to ? custom.error : undefined };
}
