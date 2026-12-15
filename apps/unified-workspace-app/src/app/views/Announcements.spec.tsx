import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SESSION_EXPIRED_MESSAGE } from '../apiError';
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

  test('says the session has expired when a delete is refused with a 401', async () => {
    const { container, fetchMock } = await renderAnnouncements(adminSession);
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === 'DELETE'
          ? { ok: false, status: 401, json: async () => ({}) }
          : jsonResponse({ announcements }),
      ),
    );

    fireEvent(screen.getByText('Delete'), new CustomEvent('_click'));
    const modal = container.querySelector('goa-modal') as HTMLElement;
    await act(async () => {
      fireEvent(within(modal).getByText('Delete'), new CustomEvent('_click'));
    });

    expect(screen.getByText(SESSION_EXPIRED_MESSAGE)).toBeTruthy();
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

  test('tells the user to sign in again when Token Handler answers 401 with plain text', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: () => Promise.reject(new SyntaxError('Unexpected token U, "Unauthorized" is not valid JSON')),
    });
    render(<Announcements session={baseSession} />);

    await waitFor(() => expect(screen.getByText(/Your session has expired/)).toBeTruthy());
    expect(screen.queryByText(/not valid JSON/)).toBeNull();
  });

  test('says the service is unavailable when loading is answered 500 without a message', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.reject(new SyntaxError('not JSON')),
    });
    render(<Announcements session={baseSession} />);

    await waitFor(() => expect(screen.getByText(/temporarily unavailable/)).toBeTruthy());
    expect(screen.queryByText('HTTP 500')).toBeNull();
  });

  test('tells the user to sign in again when posting is answered 401', async () => {
    const fetchMock = jest.fn((url: string, init?: { method?: string }) =>
      Promise.resolve(
        init?.method === 'POST'
          ? { ok: false, status: 401, json: () => Promise.reject(new SyntaxError('not JSON')) }
          : jsonResponse({ announcements }),
      ),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
    const view = render(<Announcements session={adminSession} />);
    await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
    fireEvent(screen.getByText('New Announcement'), new CustomEvent('_click'));
    fireEvent(
      view.container.querySelector('goa-input[name="announcement-title"]') as HTMLElement,
      new CustomEvent('_change', { detail: { name: 'announcement-title', value: 'Title' } }),
    );
    fireEvent(
      view.container.querySelector('goa-textarea[name="announcement-body"]') as HTMLElement,
      new CustomEvent('_change', { detail: { name: 'announcement-body', value: 'Body' } }),
    );

    await act(async () => {
      fireEvent(screen.getByText('Post Announcement'), new CustomEvent('_click'));
    });

    expect(screen.getByText(/Your session has expired/)).toBeTruthy();
  });
});

describe('Announcements broadcast', () => {
  const tenants = [
    { id: 'urn:t:a', name: 'Alpha', adminEmail: 'alpha@gov.ab.ca' },
    { id: 'urn:t:b', name: 'Beta', adminEmail: null },
  ];

  const mockApi = (broadcastResponse: { ok: boolean; status?: number; body: unknown } = { ok: true, body: {} }) => {
    const fetchMock = jest.fn((url: string, init?: { method?: string }) => {
      if (url.startsWith('/api/announcements/broadcast-tenants')) return Promise.resolve(jsonResponse({ tenants }));
      if (url.endsWith('/broadcast') && init?.method === 'POST') {
        return Promise.resolve({
          ok: broadcastResponse.ok,
          status: broadcastResponse.status ?? 200,
          json: async () => broadcastResponse.body,
        });
      }
      if (url.endsWith('/broadcast-status')) {
        return Promise.resolve(
          jsonResponse({
            tenants: [
              { id: 'urn:t:a', name: 'Alpha', status: 'sent' },
              { id: 'urn:t:b', name: 'Beta', status: 'no-email' },
            ],
          }),
        );
      }
      if (init?.method === 'POST') return Promise.resolve(jsonResponse({ id: 'ann-new' }));
      return Promise.resolve(jsonResponse({ announcements }));
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  };

  const openForm = async () => {
    const view = render(<Announcements session={adminSession} />);
    await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
    fireEvent(screen.getByText('New Announcement'), new CustomEvent('_click'));
    const { container } = view;
    fireEvent(
      container.querySelector('goa-input[name="announcement-title"]') as HTMLElement,
      new CustomEvent('_change', { detail: { name: 'announcement-title', value: 'Planned outage' } }),
    );
    fireEvent(
      container.querySelector('goa-textarea[name="announcement-body"]') as HTMLElement,
      new CustomEvent('_change', { detail: { name: 'announcement-body', value: 'Offline Sunday.' } }),
    );
    return view;
  };

  const tickBroadcast = (container: HTMLElement) =>
    fireEvent(
      container.querySelector('goa-checkbox[name="announcement-broadcast"]') as HTMLElement,
      new CustomEvent('_change', { detail: { name: 'announcement-broadcast', checked: true } }),
    );

  const toggle = (container: HTMLElement, name: string, checked = true) =>
    fireEvent(
      container.querySelector(`goa-checkbox[name="${name}"]`) as HTMLElement,
      new CustomEvent('_change', { detail: { name, checked } }),
    );

  const pickTenants = (container: HTMLElement, values: string[]) =>
    values.forEach((value) => toggle(container, `broadcast-tenant-${value}`));

  const chooseAudience = (container: HTMLElement, value: 'selected' | 'all') =>
    fireEvent(
      container.querySelector('goa-radio-group[name="broadcast-audience"]') as HTMLElement,
      new CustomEvent('_change', { detail: { name: 'broadcast-audience', value } }),
    );

  const chooseAllAndConfirm = async (container: HTMLElement) => {
    await act(async () => chooseAudience(container, 'all'));
    await act(async () => toggle(container, 'broadcast-confirm-all'));
  };

  const postButton = () => screen.getByText(/^Post (Announcement|and email)/);

  test('offers the broadcast checkbox in the new announcement form', async () => {
    mockApi();
    const { container } = await openForm();

    expect(container.querySelector('goa-checkbox[name="announcement-broadcast"]')).not.toBeNull();
  });

  test('shows the audience choice only once broadcast is ticked', async () => {
    mockApi();
    const { container } = await openForm();
    expect(container.querySelector('goa-radio-group[name="broadcast-audience"]')).toBeNull();

    await act(async () => tickBroadcast(container));

    expect(container.querySelector('goa-radio-group[name="broadcast-audience"]')).not.toBeNull();
  });

  test('offers selected tenants and all tenants as separate choices', async () => {
    mockApi();
    const { container } = await openForm();

    await act(async () => tickBroadcast(container));

    const choices = Array.from(container.querySelectorAll('goa-radio-item')).map((item) => item.getAttribute('label'));
    expect(choices).toEqual(['Selected tenants', 'All tenants']);
  });

  test('defaults to selected tenants with nothing selected', async () => {
    mockApi();
    const { container } = await openForm();

    await act(async () => tickBroadcast(container));

    expect(container.querySelector('goa-radio-group[name="broadcast-audience"]')?.getAttribute('value')).toBe(
      'selected',
    );
    expect(screen.getByText('No tenants selected.')).toBeTruthy();
  });

  test('offers a checkbox per tenant with its admin email', async () => {
    mockApi();
    const { container } = await openForm();

    await act(async () => tickBroadcast(container));

    const labels = Array.from(container.querySelectorAll('goa-checkbox[name^="broadcast-tenant-"]')).map((checkbox) =>
      checkbox.getAttribute('text'),
    );
    expect(labels).toEqual(['Alpha (alpha@gov.ab.ca)', 'Beta (no email on file)']);
  });

  test('hides the tenant list and asks for confirmation when All tenants is chosen', async () => {
    mockApi();
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));

    await act(async () => chooseAudience(container, 'all'));

    expect(container.querySelector('goa-checkbox[name="broadcast-tenant-urn:t:a"]')).toBeNull();
    expect(container.querySelector('goa-checkbox[name="broadcast-confirm-all"]')).not.toBeNull();
    expect(screen.getByText(/An email will be sent to the admins of 1 tenant\./)).toBeTruthy();
  });

  test('says how many tenants will be skipped for having no email', async () => {
    mockApi();
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));

    await act(async () => chooseAudience(container, 'all'));

    expect(screen.getByText(/1 tenant with no email on file will be skipped\./)).toBeTruthy();
  });

  test('keeps Post disabled for All tenants until the admin confirms', async () => {
    mockApi();
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));
    await act(async () => chooseAudience(container, 'all'));
    expect(container.querySelector('goa-button[disabled]')).not.toBeNull();

    await act(async () => toggle(container, 'broadcast-confirm-all'));

    expect(container.querySelector('goa-button[disabled]')).toBeNull();
  });

  test('clears the confirmation when the audience is changed', async () => {
    mockApi();
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));
    await chooseAllAndConfirm(container);

    await act(async () => chooseAudience(container, 'selected'));
    await act(async () => chooseAudience(container, 'all'));

    expect(container.querySelector('goa-button[disabled]')).not.toBeNull();
  });

  test('names how many admins will be emailed on the Post button', async () => {
    mockApi();
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));

    await act(async () => pickTenants(container, ['urn:t:a']));

    expect(screen.getByText('Post and email 1 tenant admin')).toBeTruthy();
  });

  test('counts only tenants with an email on the Post button', async () => {
    mockApi();
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));
    await act(async () => pickTenants(container, ['urn:t:a']));
    await act(async () => pickTenants(container, ['urn:t:b']));

    expect(screen.getByText('Post and email 1 tenant admin')).toBeTruthy();
    expect(screen.getByText(/1 tenant with no email on file will be skipped\./)).toBeTruthy();
  });

  test('filters the tenant list by name or admin email', async () => {
    mockApi();
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));

    await act(async () =>
      fireEvent(
        container.querySelector('goa-input[name="broadcast-tenant-search"]') as HTMLElement,
        new CustomEvent('_change', { detail: { name: 'broadcast-tenant-search', value: 'alpha@' } }),
      ),
    );

    expect(container.querySelector('goa-checkbox[name="broadcast-tenant-urn:t:a"]')).not.toBeNull();
    expect(container.querySelector('goa-checkbox[name="broadcast-tenant-urn:t:b"]')).toBeNull();
  });

  test('keeps Post disabled until a tenant is selected', async () => {
    mockApi();
    const { container } = await openForm();

    await act(async () => tickBroadcast(container));

    expect(container.querySelector('goa-button[disabled]')).not.toBeNull();
  });

  test('lists every selected tenant with its admin email, even when the search hides it', async () => {
    mockApi();
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));
    await act(async () => pickTenants(container, ['urn:t:a']));
    await act(async () => pickTenants(container, ['urn:t:b']));

    await act(async () =>
      fireEvent(
        container.querySelector('goa-input[name="broadcast-tenant-search"]') as HTMLElement,
        new CustomEvent('_change', { detail: { name: 'broadcast-tenant-search', value: 'alpha@' } }),
      ),
    );

    const chips = Array.from(container.querySelectorAll('goa-filter-chip')).map((chip) => chip.getAttribute('content'));
    expect(chips).toEqual(['Alpha (alpha@gov.ab.ca)', 'Beta (no email on file)']);
  });

  test('removes a tenant from the selection with the cross on its chip', async () => {
    mockApi();
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));
    await act(async () => pickTenants(container, ['urn:t:a']));

    await act(async () => {
      fireEvent(container.querySelector('goa-filter-chip') as HTMLElement, new CustomEvent('_click'));
    });

    expect(container.querySelector('goa-filter-chip')).toBeNull();
    expect(screen.getByText('No tenants selected.')).toBeTruthy();
  });

  test('shows no chips until a tenant is selected', async () => {
    mockApi();
    const { container } = await openForm();

    await act(async () => tickBroadcast(container));

    expect(container.querySelector('goa-filter-chip')).toBeNull();
  });

  test('broadcasts the new announcement to the selected tenants', async () => {
    const fetchMock = mockApi({ ok: true, body: { sent: tenants, skipped: [], failed: [] } });
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));
    await act(async () => pickTenants(container, ['urn:t:a']));
    await act(async () => pickTenants(container, ['urn:t:b']));

    await act(async () => {
      fireEvent(postButton(), new CustomEvent('_click'));
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/announcements/ann-new/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantIds: ['urn:t:a', 'urn:t:b'] }),
    });
  });

  test('broadcasts to all tenants once All tenants is chosen and confirmed', async () => {
    const fetchMock = mockApi({ ok: true, body: { sent: tenants, skipped: [], failed: [] } });
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));
    await chooseAllAndConfirm(container);

    await act(async () => {
      fireEvent(postButton(), new CustomEvent('_click'));
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/announcements/ann-new/broadcast',
      expect.objectContaining({ body: JSON.stringify({ tenantIds: 'all' }) }),
    );
  });

  test('does not broadcast when the box is not ticked', async () => {
    const fetchMock = mockApi();
    await openForm();

    await act(async () => {
      fireEvent(screen.getByText('Post Announcement'), new CustomEvent('_click'));
    });

    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/broadcast'), expect.anything());
  });

  test('warns which tenants have no email on file after sending', async () => {
    mockApi({ ok: true, body: { sent: [tenants[0]], skipped: [tenants[1]], failed: [] } });
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));
    await chooseAllAndConfirm(container);

    await act(async () => {
      fireEvent(postButton(), new CustomEvent('_click'));
    });

    expect(screen.getByText(/No email on file for: Beta\./)).toBeTruthy();
  });

  test('says the announcement was posted when the broadcast fails', async () => {
    mockApi({ ok: false, status: 502, body: { error: 'Failed to send broadcast', detail: 'HTTP 500' } });
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));
    await chooseAllAndConfirm(container);

    await act(async () => {
      fireEvent(postButton(), new CustomEvent('_click'));
    });

    expect(
      screen.getByText(/The announcement was posted, but the broadcast failed\. Failed to send broadcast/),
    ).toBeTruthy();
  });

  test('points to the event-sender role when the broadcast is forbidden', async () => {
    mockApi({ ok: false, status: 502, body: { error: 'Failed to send broadcast', detail: 'returned HTTP 403' } });
    const { container } = await openForm();
    await act(async () => tickBroadcast(container));
    await chooseAllAndConfirm(container);

    await act(async () => {
      fireEvent(postButton(), new CustomEvent('_click'));
    });

    expect(screen.getByText(/event-sender role on event-service/)).toBeTruthy();
  });

  test('shows the delivery status of a broadcast announcement to an admin', async () => {
    const fetchMock = mockApi();
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.endsWith('/broadcast-status')
          ? jsonResponse({
              tenants: [
                { id: 'urn:t:a', name: 'Alpha', status: 'sent' },
                { id: 'urn:t:b', name: 'Beta', status: 'no-email' },
              ],
            })
          : jsonResponse({ announcements: [{ ...announcements[1], broadcast: true }] }),
      ),
    );

    const { container } = render(<Announcements session={adminSession} />);

    await waitFor(() => expect(container.querySelector('goa-accordion[heading="Delivery status"]')).not.toBeNull());
    expect(container.querySelector('goa-badge[content="Sent"]')).toBeNull();
    await act(async () => {
      fireEvent(
        container.querySelector('goa-accordion') as HTMLElement,
        new CustomEvent('_change', { detail: { open: true } }),
      );
    });
    await waitFor(() => expect(container.querySelectorAll('goa-badge')).toHaveLength(3));
    const badges = Array.from(container.querySelectorAll('goa-badge')).map((badge) => badge.getAttribute('content'));
    expect(badges).toEqual(['WARNING', 'Sent', 'No email on file']);
  });

  test('shows no delivery status for an announcement that was not broadcast', async () => {
    mockApi();
    const { container } = render(<Announcements session={adminSession} />);

    await waitFor(() => expect(screen.getByText('Scheduled Maintenance')).toBeTruthy());

    expect(container.querySelector('goa-accordion')).toBeNull();
  });
});
