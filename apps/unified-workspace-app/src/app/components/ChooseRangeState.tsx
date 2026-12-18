import { MONTH_RANGE } from '../auditLog/timeRange';
import { EmptyState } from './EmptyState';

interface ChooseRangeStateProps {
  maxLabel?: string;
}

// Shown instead of an empty log while a custom range has no valid dates, since nothing has been read.
export function ChooseRangeState({ maxLabel = MONTH_RANGE.maxLabel }: ChooseRangeStateProps) {
  return (
    <EmptyState
      icon="calendar"
      heading="Choose a start and an end date"
      description={`The range can be up to ${maxLabel}.`}
    />
  );
}
