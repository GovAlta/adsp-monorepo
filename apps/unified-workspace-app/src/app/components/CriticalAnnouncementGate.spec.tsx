import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CriticalAnnouncementGate } from './CriticalAnnouncementGate';

const announcement = (overrides: Partial<Record<string, unknown>> = {}) => ({
  id: 'ann-1',
  title: 'Keycloak upgrade',
  body: 'Tenants must update their client secrets before Friday.',
  priority: 'critical',
  createdAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const mockAnnouncements = (announcements: Array<ReturnType<typeof announcement>>) => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ announcements }),
  }) as unknown as typeof fetch;
};

describe('CriticalAnnouncementGate', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows nothing when there are no critical announcements', async () => {
    mockAnnouncements([announcement({ priority: 'warning' })]);
    const { container } = render(<CriticalAnnouncementGate />);

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(container.querySelector('goa-modal')).toBeNull();
  });

  it('shows a critical announcement as a modal until acknowledged', async () => {
    mockAnnouncements([announcement()]);
    const { container } = render(<CriticalAnnouncementGate />);

    await waitFor(() => expect(container.querySelector('goa-modal')).not.toBeNull());
    expect(container.querySelector('goa-modal')?.getAttribute('heading')).toBe('Keycloak upgrade');
    expect(screen.getByText('Tenants must update their client secrets before Friday.')).toBeTruthy();
  });

  it('dismisses the modal and remembers it was acknowledged', async () => {
    mockAnnouncements([announcement()]);
    const { container } = render(<CriticalAnnouncementGate />);

    await waitFor(() => expect(container.querySelector('goa-modal')).not.toBeNull());
    fireEvent(screen.getByText('Acknowledge'), new CustomEvent('_click'));

    await waitFor(() => expect(container.querySelector('goa-modal')).toBeNull());
    expect(JSON.parse(localStorage.getItem('uw.announcements.acknowledged') ?? '[]')).toContain('ann-1');
  });

  it('does not show an announcement already acknowledged in a previous session', async () => {
    localStorage.setItem('uw.announcements.acknowledged', JSON.stringify(['ann-1']));
    mockAnnouncements([announcement()]);
    const { container } = render(<CriticalAnnouncementGate />);

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(container.querySelector('goa-modal')).toBeNull();
  });

  it('groups multiple pending critical announcements into a single modal', async () => {
    mockAnnouncements([announcement(), announcement({ id: 'ann-2', title: 'Second critical notice' })]);
    const { container } = render(<CriticalAnnouncementGate />);

    await waitFor(() => expect(container.querySelector('goa-modal')).not.toBeNull());
    expect(container.querySelector('goa-modal')?.getAttribute('heading')).toBe('2 critical announcements');
    expect(screen.getByText('Keycloak upgrade')).toBeTruthy();
    expect(screen.getByText('Second critical notice')).toBeTruthy();
  });

  it('acknowledges every pending critical announcement at once', async () => {
    mockAnnouncements([announcement(), announcement({ id: 'ann-2', title: 'Second critical notice' })]);
    const { container } = render(<CriticalAnnouncementGate />);

    await waitFor(() => expect(container.querySelector('goa-modal')).not.toBeNull());
    fireEvent(screen.getByText('Acknowledge'), new CustomEvent('_click'));

    await waitFor(() => expect(container.querySelector('goa-modal')).toBeNull());
    const acknowledged = JSON.parse(localStorage.getItem('uw.announcements.acknowledged') ?? '[]');
    expect(acknowledged).toEqual(expect.arrayContaining(['ann-1', 'ann-2']));
  });
});
