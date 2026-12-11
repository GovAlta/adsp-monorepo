import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SessionResponse } from '../types';
import { Announcements } from './Announcements';

const baseSession: SessionResponse = {
  authenticated: true,
  user: { sub: 'user-1', email: 'najila.manzoor@gov.ab.ca', name: 'Najila Manzoor' },
  platformRoles: [],
  tenants: [],
  shell: 'authenticated',
  platformRole: 'none',
};

const adminSession: SessionResponse = { ...baseSession, platformRole: 'admin' };

const announcements = [
  {
    id: 'ann-welcome',
    title: 'Welcome to ADSP Unified Workspace',
    body: 'Your single front door to the platform.',
    priority: 'info',
    createdAt: '2026-11-30T19:39:00.000Z',
    author: 'ADSP Team',
  },
  {
    id: 'ann-maintenance',
    title: 'Scheduled Maintenance',
    body: 'Unavailable Saturday from 2:00 to 4:00 AM.',
    priority: 'warning',
    createdAt: '2026-12-03T17:39:00.000Z',
    author: 'Platform Operations',
  },
];

const jsonResponse = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

const renderAnnouncements = async (session: SessionResponse, items: unknown[] = announcements) => {
  const fetchMock = jest.fn().mockResolvedValue(jsonResponse({ announcements: items }));
  global.fetch = fetchMock;
  const view = render(<Announcements session={session} />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
  await act(async () => undefined);
  return { ...view, fetchMock };
};

describe('Announcements', () => {
  test('lists each announcement title', async () => {
    await renderAnnouncements(baseSession);

    expect(screen.getByText('Scheduled Maintenance')).toBeTruthy();
  });

  test('counts the announcements in the page description', async () => {
    await renderAnnouncements(baseSession);

    expect(screen.getByText('2 platform announcements')).toBeTruthy();
  });

  test('uses the singular when there is one announcement', async () => {
    await renderAnnouncements(baseSession, [announcements[0]]);

    expect(screen.getByText('1 platform announcement')).toBeTruthy();
  });

  test('links back to the overview', async () => {
    await renderAnnouncements(baseSession);

    expect(screen.getByText('Back to Overview').getAttribute('href')).toBe('#overview');
  });

  test('shows the priority of each announcement as a badge', async () => {
    const { container } = await renderAnnouncements(baseSession);

    const badges = Array.from(container.querySelectorAll('goa-badge')).map((badge) => badge.getAttribute('content'));

    expect(badges).toEqual(['INFO', 'WARNING']);
  });

  test('tells a regular user to check back later when there are no announcements', async () => {
    await renderAnnouncements(baseSession, []);

    expect(screen.getByText('Check back later.')).toBeTruthy();
  });

  test('invites an admin to post when there are no announcements', async () => {
    await renderAnnouncements(adminSession, []);

    expect(screen.getByText('Post an announcement to notify all platform users.')).toBeTruthy();
  });

  test('hides the New Announcement button from users without a platform role', async () => {
    await renderAnnouncements(baseSession);

    expect(screen.queryByText('New Announcement')).toBeNull();
  });

  test('shows the New Announcement button to a platform admin', async () => {
    await renderAnnouncements(adminSession);

    expect(screen.getByText('New Announcement')).toBeTruthy();
  });

  test('offers Delete only for announcements other than the welcome message', async () => {
    await renderAnnouncements(adminSession);

    expect(screen.getAllByText('Delete')).toHaveLength(1);
  });

  test('deletes an announcement and reloads the list', async () => {
    const { container, fetchMock } = await renderAnnouncements(adminSession);

    fireEvent(screen.getByText('Delete'), new CustomEvent('_click'));
    const modal = container.querySelector('goa-modal') as HTMLElement;
    await act(async () => {
      fireEvent(within(modal).getByText('Delete'), new CustomEvent('_click'));
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/announcements/ann-maintenance', { method: 'DELETE' });
  });

  test('does not delete when the confirmation is cancelled', async () => {
    const { container, fetchMock } = await renderAnnouncements(adminSession);

    fireEvent(screen.getByText('Delete'), new CustomEvent('_click'));
    const modal = container.querySelector('goa-modal') as HTMLElement;
    await act(async () => {
      fireEvent(within(modal).getByText('Cancel'), new CustomEvent('_click'));
    });

    expect(fetchMock).not.toHaveBeenCalledWith('/api/announcements/ann-maintenance', { method: 'DELETE' });
  });

  test('opens the new announcement form', async () => {
    const { container } = await renderAnnouncements(adminSession);

    fireEvent(screen.getByText('New Announcement'), new CustomEvent('_click'));

    expect(container.querySelector('goa-input[name="announcement-title"]')).not.toBeNull();
  });

  test('keeps Post Announcement disabled until a title and message are entered', async () => {
    const { container } = await renderAnnouncements(adminSession);

    fireEvent(screen.getByText('New Announcement'), new CustomEvent('_click'));

    expect(container.querySelector('goa-button[disabled]')?.textContent).toBe('Post Announcement');
  });

  test('posts the entered announcement', async () => {
    const { container, fetchMock } = await renderAnnouncements(adminSession);
    fireEvent(screen.getByText('New Announcement'), new CustomEvent('_click'));
    fireEvent(
      container.querySelector('goa-input[name="announcement-title"]') as HTMLElement,
      new CustomEvent('_change', { detail: { name: 'announcement-title', value: 'Planned outage' } }),
    );
    fireEvent(
      container.querySelector('goa-textarea[name="announcement-body"]') as HTMLElement,
      new CustomEvent('_change', { detail: { name: 'announcement-body', value: 'Offline Sunday 1:00 to 2:00 AM.' } }),
    );

    await act(async () => {
      fireEvent(screen.getByText('Post Announcement'), new CustomEvent('_click'));
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/announcements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Planned outage', body: 'Offline Sunday 1:00 to 2:00 AM.', priority: 'info' }),
    });
  });

  test('shows the server error when announcements cannot be loaded', async () => {
    const fetchMock = jest.fn().mockResolvedValue(jsonResponse({ error: 'Sign-in required.' }, false));
    global.fetch = fetchMock;
    render(<Announcements session={baseSession} />);

    await waitFor(() => expect(screen.getByText('Sign-in required.')).toBeTruthy());
  });
});
