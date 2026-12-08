import { render, screen } from '@testing-library/react';
import { StatTile } from './StatTile';

describe('StatTile', () => {
  test('shows the label', () => {
    render(<StatTile label="Total Tenants" value={31} />);

    expect(screen.getByText('Total Tenants')).toBeTruthy();
  });

  test('shows the value', () => {
    render(<StatTile label="Total Tenants" value={31} />);

    expect(screen.getByText('31')).toBeTruthy();
  });

  test('shows a spinner instead of the value while loading', () => {
    const { container } = render(<StatTile label="Total Tenants" value={0} loading />);

    expect(container.querySelector('goa-spinner')).not.toBeNull();
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Loading Total Tenants');
    expect(screen.queryByText('0')).toBeNull();
  });

  test('renders no icon tile when no icon is given', () => {
    const { container } = render(<StatTile label="Total Tenants" value={31} />);

    expect(container.querySelector('.icon-tile')).toBeNull();
  });

  test('tints the icon tile with the requested tone', () => {
    const { container } = render(<StatTile label="Active Tenants" value={28} icon="checkmark-circle" tone="success" />);

    expect(container.querySelector('.icon-tile--success')).not.toBeNull();
  });

  test('shows a positive trend as a success badge', () => {
    const { container } = render(<StatTile label="Total Tenants" value={31} trend={12} />);

    const badge = container.querySelector('goa-badge') as HTMLElement;

    expect(badge.getAttribute('type')).toBe('success');
    expect(badge.getAttribute('content')).toBe('12%');
  });

  test('shows a negative trend as an emergency badge with its absolute value', () => {
    const { container } = render(<StatTile label="Total Tenants" value={31} trend={-5} />);

    const badge = container.querySelector('goa-badge') as HTMLElement;

    expect(badge.getAttribute('type')).toBe('emergency');
    expect(badge.getAttribute('content')).toBe('5%');
  });
});
