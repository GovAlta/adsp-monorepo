import { formatRelativeTime } from './format';

const agoMinutes = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();

describe('formatRelativeTime', () => {
  test('says just now within the first minute', () => {
    expect(formatRelativeTime(agoMinutes(0))).toBe('just now');
  });

  test('uses minutes under an hour', () => {
    expect(formatRelativeTime(agoMinutes(15))).toBe('15m ago');
  });

  test('uses hours under a day', () => {
    expect(formatRelativeTime(agoMinutes(180))).toBe('3h ago');
  });

  test('uses days after a day', () => {
    expect(formatRelativeTime(agoMinutes(60 * 24 * 3))).toBe('3d ago');
  });
});
