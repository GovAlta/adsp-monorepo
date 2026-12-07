import { render, screen } from '@testing-library/react';
import type { SessionResponse } from '../types';
import { AuthenticatedShell } from './AuthenticatedShell';

jest.mock('../links', () => ({
  useLinks: () => ({ environment: 'adsp-dev', tenantAdminUrl: null, groups: [] }),
}));
jest.mock('./useUnreadAnnouncements', () => ({ useUnreadAnnouncements: () => 0 }));

function mockView(name: string) {
  return { [name]: () => `${name} view` };
}
jest.mock('../views/Overview', () => mockView('Overview'));
jest.mock('../views/MyTenants', () => mockView('MyTenants'));
jest.mock('../views/Services', () => mockView('Services'));
jest.mock('../views/Catalogue', () => mockView('Catalogue'));
jest.mock('../views/Announcements', () => mockView('Announcements'));
jest.mock('../views/Subscriptions', () => mockView('Subscriptions'));
jest.mock('../views/NotificationsView', () => mockView('NotificationsView'));
jest.mock('../views/FormAdmin', () => mockView('FormAdmin'));
jest.mock('../views/EventLogs', () => mockView('EventLogs'));
jest.mock('../views/AuditLog', () => mockView('AuditLog'));
jest.mock('../views/Reports', () => mockView('Reports'));
jest.mock('../views/Feedback', () => mockView('Feedback'));
jest.mock('../views/PlatformAdmin', () => mockView('PlatformAdmin'));

const baseSession: SessionResponse = {
  authenticated: true,
  user: { sub: 'user-1', email: 'najila.manzoor@gov.ab.ca', name: 'Najila Manzoor' },
  platformRoles: [],
  tenants: [],
  shell: 'authenticated',
  platformRole: 'none',
};

const adminSession: SessionResponse = { ...baseSession, shell: 'operator', platformRole: 'admin' };

describe('AuthenticatedShell', () => {
  afterEach(() => {
    window.location.hash = '';
  });

  test('opens the overview by default', () => {
    render(<AuthenticatedShell session={baseSession} />);

    expect(screen.getByText('Overview view')).toBeTruthy();
  });

  test('opens a workspace section for a user without a platform role', () => {
    window.location.hash = '#tenants';

    render(<AuthenticatedShell session={baseSession} />);

    expect(screen.getByText('MyTenants view')).toBeTruthy();
  });

  test('opens a platform section for a platform admin', () => {
    window.location.hash = '#audit';

    render(<AuthenticatedShell session={adminSession} />);

    expect(screen.getByText('AuditLog view')).toBeTruthy();
  });

  test('opens the service catalogue for a user without a platform role', () => {
    window.location.hash = '#services';

    render(<AuthenticatedShell session={baseSession} />);

    expect(screen.getByText('Catalogue view')).toBeTruthy();
  });

  test('opens the service catalogue for a platform admin', () => {
    window.location.hash = '#services';

    render(<AuthenticatedShell session={adminSession} />);

    expect(screen.getByText('Catalogue view')).toBeTruthy();
  });

  test('opens the service adoption page for a platform admin', () => {
    window.location.hash = '#adoption';

    render(<AuthenticatedShell session={adminSession} />);

    expect(screen.getByText('Services view')).toBeTruthy();
  });

  test('shows not found for the service adoption page without a platform role', () => {
    window.location.hash = '#adoption';

    render(<AuthenticatedShell session={baseSession} />);

    expect(screen.getByText('Page not found')).toBeTruthy();
  });

  test('opens the platform admin page for a platform admin', () => {
    window.location.hash = '#platform';

    render(<AuthenticatedShell session={adminSession} />);

    expect(screen.getByText('PlatformAdmin view')).toBeTruthy();
  });

  test.each(['audit', 'platform', 'reports'])('shows not found for the %s page without a platform role', (hash) => {
    window.location.hash = `#${hash}`;

    render(<AuthenticatedShell session={baseSession} />);

    expect(screen.getByText('Page not found')).toBeTruthy();
  });

  test('does not render a restricted view for a user without a platform role', () => {
    window.location.hash = '#audit';

    render(<AuthenticatedShell session={baseSession} />);

    expect(screen.queryByText('AuditLog view')).toBeNull();
  });

  test.each(['nowhere', 'constructor', '__proto__'])('shows not found for the unknown page %s', (hash) => {
    window.location.hash = `#${hash}`;

    render(<AuthenticatedShell session={adminSession} />);

    expect(screen.getByText('Page not found')).toBeTruthy();
  });

  test('lists the operations sections in the menu for a platform user', () => {
    const { container } = render(<AuthenticatedShell session={adminSession} />);

    expect(container.querySelector('goa-side-menu > a[href="#events"]')?.textContent).toBe('Event Logs');
  });

  test('hides the operations sections from the menu without a platform role', () => {
    const { container } = render(<AuthenticatedShell session={baseSession} />);

    expect(container.querySelector('goa-side-menu > a[href="#events"]')).toBeNull();
  });
});
