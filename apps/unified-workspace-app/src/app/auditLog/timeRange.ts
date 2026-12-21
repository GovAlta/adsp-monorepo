import type { AuditTimeRange } from './types';

export type RangePreset = '12h' | '24h' | '7d' | '30d' | '90d' | '12m' | 'custom';

export const RANGE_PRESETS: Array<{ value: RangePreset; label: string }> = [
  { value: '12h', label: 'Last 12 hours' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'custom', label: 'Custom dates' },
];

export const DEFAULT_PRESET: Exclude<RangePreset, 'custom'> = '12h';

export interface RangeLimit {
  presets: Array<{ value: RangePreset; label: string }>;
  maxDays: number;
  maxLabel: string;
}

export const MONTH_RANGE: RangeLimit = { presets: RANGE_PRESETS, maxDays: 31, maxLabel: '31 days' };

// The end day counts in full, so 12 months of custom dates can span 366 days.
export const YEAR_RANGE: RangeLimit = {
  presets: [
    ...RANGE_PRESETS.slice(0, -1),
    { value: '90d', label: 'Last 90 days' },
    { value: '12m', label: 'Last 12 months' },
    ...RANGE_PRESETS.slice(-1),
  ],
  maxDays: 366,
  maxLabel: '12 months',
};

const HOUR_MS = 3_600_000;
const PRESET_HOURS: Record<Exclude<RangePreset, 'custom'>, number> = {
  '12h': 12,
  '24h': 24,
  '7d': 168,
  '30d': 720,
  '90d': 2160,
  '12m': 365 * 24,
};

export function presetRange(preset: Exclude<RangePreset, 'custom'>, now = new Date()): AuditTimeRange {
  return {
    occurredFrom: new Date(now.getTime() - PRESET_HOURS[preset] * HOUR_MS).toISOString(),
    occurredTo: now.toISOString(),
  };
}

// Dates are yyyy-mm-dd in the user's time zone, and the end date counts in full.
export function customRange(
  from: string,
  to: string,
  limit: RangeLimit = MONTH_RANGE,
): { range: AuditTimeRange } | { error: string } {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T23:59:59.999`);
  if (!from || !to || isNaN(start.getTime()) || isNaN(end.getTime())) {
    return { error: 'Choose a start and an end date.' };
  }
  if (start > end) {
    return { error: 'The start date must be on or before the end date.' };
  }
  if (end.getTime() - start.getTime() > limit.maxDays * 24 * HOUR_MS) {
    return { error: `Choose a range of ${limit.maxLabel} or less.` };
  }
  return { range: { occurredFrom: start.toISOString(), occurredTo: end.toISOString() } };
}

// A custom range's error shows only once both dates are entered.
export function selectRange(
  preset: RangePreset,
  rangeEnd: number,
  from: string,
  to: string,
  limit: RangeLimit = MONTH_RANGE,
): { range?: AuditTimeRange; error?: string } {
  if (preset !== 'custom') return { range: presetRange(preset, new Date(rangeEnd)) };
  const custom = customRange(from, to, limit);
  return 'range' in custom ? custom : { error: from && to ? custom.error : undefined };
}
