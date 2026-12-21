import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { TenantConnectionsProvider } from '../TenantConnectionsContext';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';
import { AuthenticatedShell } from './AuthenticatedShell';

jest.mock('../links', () => ({
  useLinks: () => ({ environment: 'adsp-dev', tenantAdminUrl: null, groups: [] }),
}));
jest.mock('../components/TenantConnectionsNotice', () => ({ TenantConnectionsNotice: () => null }));
jest.mock('../useApi', () => ({
  useApi: jest.fn(() => ({ data: undefined, loading: true, error: null, reload: jest.fn() })),
}));
jest.mock('../TenantConnectionsContext', () => ({
  TenantConnectionsProvider: jest.fn(({ children }: { children: ReactNode }) => children),
  TenantConnectionsGate: ({ children }: { children: ReactNode }) => children,
}));

function mockView(name: string) {
  return { [name]: () => `${name} view` };
}
jest.mock('../views/Overview', () => mockView('Overview'));
jest.mock('../views/MyTenants', () => mockView('MyTenants'));
jest.mock('../views/Services', () => mockView('Services'));
jest.mock('../views/Catalogue', () => mockView('Catalogue'));
jest.mock('../views/Announcements', () => mockView('Announcements'));
jest.mock('../views/Subscriptions', () => mockView('Subscriptions'));
jest.mock('../views/FormStatistics', () => mockView('FormStatistics'));
jest.mock('../views/EventLogs', () => mockView('EventLogs'));
jest.mock('../views/AuditLog', () => mockView('AuditLog'));
jest.mock('../views/Reports', () => mockView('Reports'));
jest.mock('../views/Feedback', () => mockView('Feedback'));
jest.mock('../views/PlatformAdmin', () => mockView('PlatformAdmin'));

const baseSession: SessionResponse = {
  authenticated: true,
  user: { sub: 'user-1', email: 'najila.manzoor@gov.ab.ca', name: 'Najila Manzoor' },
  tenants: [],
  platformRole: 'none',
};

const adminSession: SessionResponse = { ...baseSession, platformRole: 'admin' };

describe('AuthenticatedShell', () => {
  afterEach(() => {
    window.location.hash = '';
  });

  test("connects to the user's member tenants, with the session's cookie check", () => {
    jest.mocked(useApi).mockReturnValueOnce({
      data: {
        tenants: [
          { id: 'urn:t1', name: 'Alpha', roles: ['admin'] },
          { id: 'urn:t2', name: 'Beta', roles: null },
        ],
      },
      loading: false,
      error: null,
      reload: jest.fn(),
    });

    render(<AuthenticatedShell session={{ ...baseSession, cookieCheckUrl: 'https://kc.example/check' }} />);

    expect(jest.mocked(TenantConnectionsProvider).mock.lastCall?.[0]).toMatchObject({
      memberTenantIds: ['urn:t1'],
      cookieCheckUrl: 'https://kc.example/check',
    });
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

  test('shows not found for form statistics without a platform role', () => {
    window.location.hash = '#forms';

    render(<AuthenticatedShell session={baseSession} />);

    expect(screen.getByText('Page not found')).toBeTruthy();
  });

  test('opens form statistics for a platform admin', () => {
    window.location.hash = '#forms';

    render(<AuthenticatedShell session={adminSession} />);

    expect(screen.getByText('FormStatistics view')).toBeTruthy();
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

  test('opens reports for a user without a platform role', () => {
    window.location.hash = '#reports';

    render(<AuthenticatedShell session={baseSession} />);

    expect(screen.getByText('Reports view')).toBeTruthy();
  });

  test.each(['audit', 'platform'])('shows not found for the %s page without a platform role', (hash) => {
    window.location.hash = `#${hash}`;

    render(<AuthenticatedShell session={baseSession} />);

    expect(screen.getByText('Page not found')).toBeTruthy();
  });

  test('shows not found for the platform admin page to a platform operator', () => {
    window.location.hash = '#platform';

    render(<AuthenticatedShell session={{ ...adminSession, platformRole: 'operator' }} />);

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
