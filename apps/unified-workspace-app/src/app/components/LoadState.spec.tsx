import { fireEvent, render, screen } from '@testing-library/react';
import { LoadState } from './LoadState';

describe('LoadState', () => {
  test('shows a skeleton while loading', () => {
    const { container } = render(
      <LoadState loading={true}>
        <div>Loaded content</div>
      </LoadState>,
    );

    expect(container.querySelector('goa-skeleton')).not.toBeNull();
  });

  test('hides the content while loading', () => {
    render(
      <LoadState loading={true}>
        <div>Loaded content</div>
      </LoadState>,
    );

    expect(screen.queryByText('Loaded content')).toBeNull();
  });

  test('shows the error in an emergency callout', () => {
    const { container } = render(
      <LoadState loading={false} error="HTTP 502">
        <div>Loaded content</div>
      </LoadState>,
    );

    expect(container.querySelector('goa-callout[type="emergency"]')?.textContent).toContain('HTTP 502');
  });

  test('hides the content on error', () => {
    render(
      <LoadState loading={false} error="HTTP 502">
        <div>Loaded content</div>
      </LoadState>,
    );

    expect(screen.queryByText('Loaded content')).toBeNull();
  });

  test('offers no retry without a handler', () => {
    render(
      <LoadState loading={false} error="HTTP 502">
        <div>Loaded content</div>
      </LoadState>,
    );

    expect(screen.queryByText('Try again')).toBeNull();
  });

  test('retries from the error callout', () => {
    const onRetry = jest.fn();
    render(
      <LoadState loading={false} error="HTTP 502" onRetry={onRetry}>
        <div>Loaded content</div>
      </LoadState>,
    );

    fireEvent(screen.getByText('Try again').closest('goa-button') as Element, new CustomEvent('_click'));

    expect(onRetry).toHaveBeenCalled();
  });

  test('shows the content once loaded', () => {
    render(
      <LoadState loading={false}>
        <div>Loaded content</div>
      </LoadState>,
    );

    expect(screen.getByText('Loaded content')).toBeTruthy();
  });
});
