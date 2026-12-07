import { render, screen } from '@testing-library/react';
import { PageHeader } from './PageHeader';

describe('PageHeader', () => {
  test('shows the page title as the main heading', () => {
    const { container } = render(<PageHeader title="Announcements" />);

    expect(container.querySelector('goa-text[as="h1"]')?.textContent).toBe('Announcements');
  });

  test('shows the description when given', () => {
    render(<PageHeader title="Announcements" description="3 platform announcements" />);

    expect(screen.getByText('3 platform announcements')).toBeTruthy();
  });

  test('links back to the overview by default', () => {
    render(<PageHeader title="Announcements" />);

    const link = screen.getByText('Back to Overview');

    expect(link.getAttribute('href')).toBe('#overview');
  });

  test('links to a custom destination when given', () => {
    render(<PageHeader title="Event Logs" backHref="#tenants" backLabel="Back to My Tenants" />);

    expect(screen.getByText('Back to My Tenants').getAttribute('href')).toBe('#tenants');
  });

  test('renders the page actions', () => {
    render(<PageHeader title="Announcements" actions={<button>New Announcement</button>} />);

    expect(screen.getByText('New Announcement')).toBeTruthy();
  });
});
