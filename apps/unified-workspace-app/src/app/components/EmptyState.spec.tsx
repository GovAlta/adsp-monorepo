import { render, screen } from '@testing-library/react';
import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  test('shows the heading', () => {
    render(<EmptyState icon="megaphone" heading="No announcements" />);

    expect(screen.getByText('No announcements')).toBeTruthy();
  });

  test('shows the description when provided', () => {
    render(<EmptyState icon="megaphone" heading="No announcements" description="Check back later." />);

    expect(screen.getByText('Check back later.')).toBeTruthy();
  });

  test('omits the description when not provided', () => {
    const { container } = render(<EmptyState icon="megaphone" heading="No announcements" />);

    expect(container.querySelectorAll('goa-text')).toHaveLength(1);
  });

  test('renders the action when provided', () => {
    render(<EmptyState icon="megaphone" heading="No announcements" action={<button>Learn more</button>} />);

    expect(screen.getByText('Learn more')).toBeTruthy();
  });

  test('renders the icon', () => {
    const { container } = render(<EmptyState icon="megaphone" heading="No announcements" />);

    expect(container.querySelector('goa-icon')?.getAttribute('type')).toBe('megaphone');
  });

  test('hides the decorative icon from assistive technology', () => {
    const { container } = render(<EmptyState icon="megaphone" heading="No announcements" />);

    expect(container.querySelector('goa-icon')?.parentElement?.getAttribute('aria-hidden')).toBe('true');
  });
});
