import React, { FunctionComponent, useEffect, useState } from 'react';
import { GoabDropdown, GoabDropdownItem, GoabInput } from '@abgov/react-components';
import type { GoabDropdownOnChangeDetail, GoabInputOnChangeDetail } from '@abgov/ui-components-common';
import styled from 'styled-components';

export type DurationUnit = 'days' | 'hours' | 'minutes' | 'seconds';

export interface Duration {
  amount: string;
  unit: DurationUnit;
}

const UNITS: { unit: DurationUnit; size: number }[] = [
  { unit: 'days', size: 86400 },
  { unit: 'hours', size: 3600 },
  { unit: 'minutes', size: 60 },
  { unit: 'seconds', size: 1 },
];

/** Splits seconds into the largest unit that divides them evenly, such as 7776000 into 90 days. */
export function splitSeconds(total: number): Duration {
  if (!Number.isInteger(total) || total < 0) {
    return { amount: '', unit: 'days' };
  }
  const match = total > 0 ? UNITS.find(({ size }) => total % size === 0) : undefined;
  const { unit, size } = match ?? UNITS[0];
  return { amount: String(total / size), unit };
}

/** Total seconds; an empty amount counts as 0 and anything but a whole number is NaN. */
export function toSeconds({ amount, unit }: Duration): number {
  const text = amount.trim();
  if (text === '') {
    return 0;
  }
  if (!/^\d+$/.test(text)) {
    return NaN;
  }
  return Number(text) * (UNITS.find((u) => u.unit === unit)?.size ?? 1);
}

interface DurationInputProps {
  name: string;
  /** The duration in seconds, as text. */
  value: string;
  error?: boolean;
  onChange: (value: string) => void;
  testId: string;
}

export const DurationInput: FunctionComponent<DurationInputProps> = ({ name, value, error, onChange, testId }) => {
  const [duration, setDuration] = useState<Duration>(() => splitSeconds(Number(value)));

  // Re-split only when the value was changed from outside, so the unit the user picked is not rewritten.
  useEffect(() => {
    setDuration((current) => (Object.is(toSeconds(current), Number(value)) ? current : splitSeconds(Number(value))));
  }, [value]);

  const update = (next: Duration) => {
    setDuration(next);
    onChange(String(toSeconds(next)));
  };

  return (
    <Row>
      <GoabInput
        name={name}
        type="number"
        size="compact"
        min={0}
        value={duration.amount}
        width="8rem"
        error={error}
        onChange={(detail: GoabInputOnChangeDetail) => update({ ...duration, amount: detail.value })}
        testId={testId}
      />
      <GoabDropdown
        name={`${name}-unit`}
        size="compact"
        width="9rem"
        value={duration.unit}
        onChange={(detail: GoabDropdownOnChangeDetail) => update({ ...duration, unit: detail.value as DurationUnit })}
        testId={`${testId}-unit`}
      >
        {UNITS.map(({ unit }) => (
          <GoabDropdownItem key={unit} value={unit} label={unit} />
        ))}
      </GoabDropdown>
    </Row>
  );
};

const Row = styled.div`
  display: flex;
  gap: 0.5rem;
  align-items: center;
`;
