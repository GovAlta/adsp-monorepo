import { fireEvent, render } from '@testing-library/react';
import { useLinks } from '../links';
import type { WorkspaceLinks } from '../links';
import type { SessionResponse } from '../types';
import { visibleSections } from './sections';
import { WorkspaceLayout } from './WorkspaceLayout';

jest.mock('../links');

const workspaceLinks: WorkspaceLinks = {
  environment: 'adsp-dev',
  tenantAdminUrl: 'https://adsp-dev.gov.ab.ca',
  subscriberAppUrl: 'https://subscriber.example.ca',
  groups: [
    { id: 'apps', label: 'Apps', icon: '', links: [{ label: 'Task', href: 'https://task.example.ca' }] },
    {
      id: 'infra',
      label: 'Infrastructure',
      icon: '',
      links: [{ label: 'Grafana', href: 'https://grafana.example.ca' }],
    },
    {
      id: 'services',
      label: 'Services',
      icon: '',
      links: [{ label: 'Form Service', href: 'https://form.example.ca' }],
    },
    { id: 'docs', label: 'Documentation', icon: '', links: [{ label: 'Docs', href: 'https://docs.example.ca' }] },
    {
      id: 'support',
      label: 'Support',
      icon: '',
      links: [{ label: 'Support Request', href: 'https://bernie.example.ca' }],
    },
  ],
};

const session: SessionResponse = {
  authenticated: true,
  user: { sub: 'user-1', email: 'najila.manzoor@gov.ab.ca', name: 'Najila Manzoor' },
  platformRoles: [],
  tenants: [],
  shell: 'authenticated',
  platformRole: 'none',
};

const adminSession: SessionResponse = { ...session, platformRole: 'admin' };

const renderLayout = (overrides: Partial<React.ComponentProps<typeof WorkspaceLayout>> = {}) => {
  const onNavigate = jest.fn();
  const props = {
    session,
    sections: visibleSections(session),
    activeHash: 'overview',
    onNavigate,
    children: <div>Page content</div>,
    ...overrides,
  };
  const view = render(<WorkspaceLayout {...props} />);
  return { ...view, props, onNavigate };
};

const headingsOf = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('goa-side-menu-heading')).map((heading) => heading.textContent);

const logoutMock = () => {
  const fetchMock = jest.fn().mockResolvedValue({ json: async () => ({ realmLogoutUrl: '#signed-out' }) });
  global.fetch = fetchMock;
  return fetchMock;
};

describe('WorkspaceLayout', () => {
  beforeEach(() => {
    jest.mocked(useLinks).mockReturnValue(workspaceLinks);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('renders the page content in the main region', () => {
    const { getByRole } = renderLayout();

    expect(getByRole('main').textContent).toBe('Page content');
  });

  test('keeps the navigation closed on small screens until the menu button is used', () => {
    const { getByRole } = renderLayout();

    expect(getByRole('navigation').classList.contains('workspace__nav--open')).toBe(false);
  });

  test('opens the navigation from the menu button', () => {
    const { container, getByRole } = renderLayout();

    fireEvent(container.querySelector('.workspace__menu-toggle goa-button') as HTMLElement, new CustomEvent('_click'));

    expect(getByRole('navigation').classList.contains('workspace__nav--open')).toBe(true);
  });

  test('labels the menu button with text', () => {
    const { container } = renderLayout();

    expect(container.querySelector('.workspace__menu-toggle goa-button')?.textContent).toBe('Menu');
  });

  test('closes the navigation after moving to another section', () => {
    const { container, getByRole, rerender, props } = renderLayout();
    fireEvent(container.querySelector('.workspace__menu-toggle goa-button') as HTMLElement, new CustomEvent('_click'));

    rerender(<WorkspaceLayout {...props} activeHash="tenants" />);

    expect(getByRole('navigation').classList.contains('workspace__nav--open')).toBe(false);
  });

  test.each([
    ['Overview', '#overview'],
    ['My Tenants', '#tenants'],
    ['Services', '#services'],
    ['Announcements', '#announcements'],
    ['Subscriptions', '#subscriptions'],
  ])('links %s to %s in the side menu', (label, href) => {
    const { container } = renderLayout();

    const link = container.querySelector(`goa-side-menu > a[href="${href}"]`);

    expect(link?.textContent).toBe(label);
  });

  test('marks only the active section as current', () => {
    const { container } = renderLayout({ activeHash: 'tenants' });

    const current = Array.from(container.querySelectorAll('goa-side-menu > a.current'));

    expect(current.map((link) => link.textContent)).toEqual(['My Tenants']);
  });

  test('colours only the active section icon', () => {
    const { container } = renderLayout({ activeHash: 'tenants' });

    const icons = Array.from(container.querySelectorAll('goa-side-menu > a[data-section] goa-icon'));

    expect(icons.map((icon) => icon.getAttribute('fillcolor'))).toEqual([
      null,
      'var(--goa-color-interactive-default)',
      null,
      null,
      null,
    ]);
  });

  test('moves the current marker when the active section changes', () => {
    const { container, rerender, props } = renderLayout({ activeHash: 'overview' });

    rerender(<WorkspaceLayout {...props} activeHash="services" />);

    const current = Array.from(container.querySelectorAll('goa-side-menu > a.current'));
    expect(current.map((link) => link.textContent)).toEqual(['Services']);
  });

  test('restores the current marker when the side menu clears it', async () => {
    const { container } = renderLayout({ activeHash: 'tenants' });
    const link = container.querySelector('goa-side-menu > a[href="#tenants"]') as HTMLElement;

    link.classList.remove('current');
    await Promise.resolve();

    expect(link.classList.contains('current')).toBe(true);
  });

  test('shows the signed-in user name in the header', () => {
    const { getByText } = renderLayout();

    expect(getByText('Najila Manzoor')).toBeTruthy();
  });

  test('shows the first letter of the user name in the avatar', () => {
    const { container } = renderLayout();

    expect(container.querySelector('.workspace__avatar')?.textContent).toBe('N');
  });

  test('falls back to the email for the avatar when the user has no name', () => {
    const { container } = renderLayout({
      session: { ...session, user: { sub: 'user-1', email: 'zoe@gov.ab.ca', name: '' } },
    });

    expect(container.querySelector('.workspace__avatar')?.textContent).toBe('Z');
  });

  test('shows the platform role badge for a platform admin', () => {
    const { container } = renderLayout({ session: adminSession });

    const badges = Array.from(container.querySelectorAll('goa-badge'));

    expect(badges.map((badge) => badge.getAttribute('content'))).toContain('Platform Admin');
  });

  test('shows the platform role badge for a platform operator', () => {
    const { container } = renderLayout({ session: { ...session, platformRole: 'operator' } });

    const badges = Array.from(container.querySelectorAll('goa-badge'));

    expect(badges.map((badge) => badge.getAttribute('content'))).toContain('Platform Operator');
  });

  test('shows no platform role badge for a user without a platform role', () => {
    const { container } = renderLayout();

    const badges = Array.from(container.querySelectorAll('goa-badge'));

    expect(badges.map((badge) => badge.getAttribute('content'))).not.toContain('Platform Admin');
  });

  test.each(['Apps', 'Infrastructure', 'Documentation', 'Support'])('lists the %s tool group', (heading) => {
    const { container } = renderLayout();

    expect(headingsOf(container)).toContain(heading);
  });

  test('does not repeat the services list in the tool groups', () => {
    const { container } = renderLayout();

    expect(container.querySelector('goa-side-menu > a[href="https://form.example.ca"]')).toBeNull();
  });

  test('omits groups the links endpoint does not return', () => {
    jest.mocked(useLinks).mockReturnValue({ ...workspaceLinks, groups: workspaceLinks.groups.slice(0, 1) });
    const { container } = renderLayout();

    expect(headingsOf(container)).not.toContain('Infrastructure');
  });

  test('lists the links of each tool group in the side menu', () => {
    const { container } = renderLayout();

    expect(container.querySelector('goa-side-menu > a[href="https://task.example.ca"]')?.textContent).toBe('Task');
  });

  test('opens tool links in a new tab without an opener', () => {
    const { container } = renderLayout();

    const link = container.querySelector('goa-side-menu > a[href="https://bernie.example.ca"]') as HTMLAnchorElement;

    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  test('shows the environment badge', () => {
    const { container } = renderLayout();

    const badges = Array.from(container.querySelectorAll('goa-badge'));

    expect(badges.map((badge) => badge.getAttribute('content'))).toContain('adsp-dev');
  });

  test('hides the environment badge when the environment is unknown', () => {
    jest.mocked(useLinks).mockReturnValue({ ...workspaceLinks, environment: null });
    const { container } = renderLayout();

    expect(container.querySelector('.workspace__environment')).toBeNull();
  });

  test('shows the full name as a tooltip on the user chip', () => {
    const { container } = renderLayout();

    expect(container.querySelector('.workspace__user')?.getAttribute('title')).toBe('Najila Manzoor');
  });

  test('wraps the role badge so it can be hidden on small screens', () => {
    const { container } = renderLayout({ session: adminSession });

    expect(container.querySelector('.workspace__user-role goa-badge')?.getAttribute('content')).toBe('Platform Admin');
  });

  test('wraps the user name so it can be hidden on small screens', () => {
    const { container } = renderLayout();

    expect(container.querySelector('.workspace__user-name')?.textContent).toBe('Najila Manzoor');
  });

  test('offers a skip link to the main content', () => {
    const { container } = renderLayout();

    expect(container.querySelector('a.skip-link')?.getAttribute('href')).toBe('#main-content');
  });

  test('moves focus to the main content from the skip link', () => {
    const { container, getByRole } = renderLayout();

    fireEvent.click(container.querySelector('a.skip-link') as HTMLElement);

    expect(document.activeElement).toBe(getByRole('main'));
  });

  test('keeps the page hash unchanged when the skip link is used', () => {
    window.location.hash = '#tenants';
    const { container } = renderLayout();

    fireEvent.click(container.querySelector('a.skip-link') as HTMLElement);

    expect(window.location.hash).toBe('#tenants');
  });

  test('marks only the active section link as the current page', () => {
    const { container } = renderLayout({ activeHash: 'services' });

    const current = Array.from(container.querySelectorAll('goa-side-menu > a[aria-current="page"]'));

    expect(current.map((link) => link.textContent)).toEqual(['Services']);
  });

  test('sets the document title from the active section', () => {
    renderLayout({ activeHash: 'tenants' });

    expect(document.title).toBe('My Tenants | ADSP Unified Workspace');
  });

  test('sets a not found title when the active page is not available', () => {
    renderLayout({ activeHash: 'audit' });

    expect(document.title).toBe('Page not found | ADSP Unified Workspace');
  });

  test('shows only the tool group headings for a user without a platform role', () => {
    const { container } = renderLayout();

    expect(headingsOf(container)).toEqual(['Operations', 'Apps', 'Infrastructure', 'Documentation', 'Support']);
  });

  test('groups the platform sections under Operations and Admin headings', () => {
    const { container } = renderLayout({ session: adminSession, sections: visibleSections(adminSession) });

    expect(headingsOf(container).slice(0, 2)).toEqual(['Operations', 'Admin']);
  });

  test('lists the platform sections for a platform admin', () => {
    const { container } = renderLayout({ session: adminSession, sections: visibleSections(adminSession) });

    expect(container.querySelector('goa-side-menu > a[href="#audit"]')?.textContent).toBe('Audit Log');
  });

  test('lists notifications in the menu for a platform admin', () => {
    const { container } = renderLayout({ session: adminSession, sections: visibleSections(adminSession) });

    expect(container.querySelector('goa-side-menu > a[href="#notifications"]')?.textContent).toBe('Notifications');
  });

  test('goes to announcements from the header shortcut', () => {
    const { container, onNavigate } = renderLayout();

    fireEvent(container.querySelector('.workspace__alert goa-button') as HTMLElement, new CustomEvent('_click'));

    expect(onNavigate).toHaveBeenCalledWith('announcements');
  });

  test('labels the announcements shortcut with text', () => {
    const { container } = renderLayout();

    expect(container.querySelector('.workspace__alert goa-button')?.textContent).toBe('Announcements');
  });

  test('shows no unread badge when there are no unread announcements', () => {
    const { container } = renderLayout();

    expect(container.querySelector('.workspace__alert-badge')).toBeNull();
  });

  test('shows the unread announcement count on the header shortcut', () => {
    const { container } = renderLayout({ unreadAnnouncements: 3 });

    expect(container.querySelector('.workspace__alert-badge goa-badge')?.getAttribute('content')).toBe('3');
  });

  test('caps the unread announcement count at 9+', () => {
    const { container } = renderLayout({ unreadAnnouncements: 12 });

    expect(container.querySelector('.workspace__alert-badge goa-badge')?.getAttribute('content')).toBe('9+');
  });

  test('announces the unread count to screen readers on the header shortcut', () => {
    const { container } = renderLayout({ unreadAnnouncements: 2 });

    expect(container.querySelector('.workspace__alert .sr-only')?.textContent).toBe(', 2 unread');
  });

  test('shows the unread count beside the announcements menu item', () => {
    const { container } = renderLayout({ unreadAnnouncements: 2 });

    expect(container.querySelector('goa-side-menu > a[href="#announcements"] goa-badge')?.getAttribute('content')).toBe(
      '2',
    );
  });

  test('announces the unread count to screen readers in the menu', () => {
    const { container } = renderLayout({ unreadAnnouncements: 2 });

    expect(container.querySelector('goa-side-menu > a[href="#announcements"] .sr-only')?.textContent).toBe(
      ', 2 unread',
    );
  });

  test('shows no unread count beside the announcements menu item when there are none', () => {
    const { container } = renderLayout();

    expect(container.querySelector('goa-side-menu > a[href="#announcements"] goa-badge')).toBeNull();
  });

  test('posts to the logout endpoint when the header Sign out is selected', () => {
    const fetchMock = logoutMock();
    const { container } = renderLayout();

    fireEvent(container.querySelector('.workspace__signout goa-button') as HTMLElement, new CustomEvent('_click'));

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
  });

  test('offers Sign out in the menu for the smallest screens', () => {
    const { container } = renderLayout();

    expect(container.querySelector('goa-side-menu > a.workspace__nav-signout')?.textContent).toBe('Sign out');
  });

  test('posts to the logout endpoint when the menu Sign out is selected', () => {
    const fetchMock = logoutMock();
    const { container } = renderLayout();

    fireEvent.click(container.querySelector('a.workspace__nav-signout') as HTMLElement);

    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
  });

  test('keeps the page hash unchanged when the menu Sign out is selected', () => {
    logoutMock();
    window.location.hash = '#tenants';
    const { container } = renderLayout();

    fireEvent.click(container.querySelector('a.workspace__nav-signout') as HTMLElement);

    expect(window.location.hash).toBe('#tenants');
  });
});
