import { EmptyState } from './EmptyState';

// Shown instead of an empty log while a custom range has no valid dates, since nothing has been read.
export function ChooseRangeState() {
  return (
    <EmptyState
      icon="calendar"
      heading="Choose a start and an end date"
      description="The range can be up to 31 days."
    />
  );
}
