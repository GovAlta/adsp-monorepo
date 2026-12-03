import { splitSeconds, toSeconds } from './DurationInput';

describe('duration helpers', () => {
  it('splits seconds into the largest unit that divides evenly', () => {
    expect(splitSeconds(7776000)).toEqual({ amount: '90', unit: 'days' });
    expect(splitSeconds(5400)).toEqual({ amount: '90', unit: 'minutes' });
    expect(splitSeconds(7200)).toEqual({ amount: '2', unit: 'hours' });
    expect(splitSeconds(45)).toEqual({ amount: '45', unit: 'seconds' });
    expect(splitSeconds(0)).toEqual({ amount: '0', unit: 'days' });
  });

  it('returns an empty amount for a value that is not a whole number of seconds', () => {
    expect(splitSeconds(NaN)).toEqual({ amount: '', unit: 'days' });
    expect(splitSeconds(-5)).toEqual({ amount: '', unit: 'days' });
  });

  it('converts the amount and unit to seconds, treating empty as 0', () => {
    expect(toSeconds({ amount: '90', unit: 'days' })).toBe(7776000);
    expect(toSeconds({ amount: '90', unit: 'minutes' })).toBe(5400);
    expect(toSeconds({ amount: '', unit: 'hours' })).toBe(0);
  });

  it('is NaN for negative, fractional or non-numeric amounts', () => {
    expect(toSeconds({ amount: '-1', unit: 'days' })).toBeNaN();
    expect(toSeconds({ amount: '1.5', unit: 'days' })).toBeNaN();
    expect(toSeconds({ amount: 'a', unit: 'days' })).toBeNaN();
  });
});
