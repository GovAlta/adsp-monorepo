import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLinks } from '../links';
import { Subscriptions } from './Subscriptions';

jest.mock('../links');

const subscriptions = [
  {
    tenantId: 'urn:t1',
    tenantName: 'Health Link Alberta',
    typeName: 'Form status updates',
    channels: ['email'],
    subscriberId: '2ef492af-0a16-470b-9ea5-c8bfa7b08a7c',
  },
  {
    tenantId: 'urn:t1',
    tenantName: 'Health Link Alberta',
    typeName: 'Application health check change',
    channels: ['email', 'sms'],
    subscriberId: '2ef492af-0a16-470b-9ea5-c8bfa7b08a7c',
  },
  {
    tenantId: 'urn:t2',
    tenantName: 'Land Titles',
    typeName: 'Payment received',
    channels: ['slack'],
    subscriberId: 'a1c3e9f0-7b2d-4e5f-9a1b-2c3d4e5f6a7b',
  },
];

const renderSubscriptions = async (body: object) => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => body }) as unknown as typeof fetch;
  const view = render(<Subscriptions />);
  await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
  return view;
};

describe('Subscriptions', () => {
  beforeEach(() => {
    jest.mocked(useLinks).mockReturnValue({
      environment: 'adsp-dev',
      tenantAdminUrl: null,
      subscriberAppUrl: 'https://subscriber.example.ca',
      groups: [],
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('lists every subscription with its tenant and type', async () => {
    await renderSubscriptions({ subscriptions, membershipsAvailable: true });

    expect(screen.getAllByText('Health Link Alberta').length).toBe(2);
    expect(screen.getByText('Land Titles')).toBeTruthy();
    expect(screen.getByText('Form status updates')).toBeTruthy();
    expect(screen.getByText('Payment received')).toBeTruthy();
  });

  test('shows the channels for each subscription', async () => {
    const { container } = await renderSubscriptions({ subscriptions, membershipsAvailable: true });

    const badges = Array.from(container.querySelectorAll('goa-badge'));
    expect(badges.map((badge) => badge.getAttribute('content'))).toEqual(
      expect.arrayContaining(['email', 'sms', 'slack']),
    );
  });

  test('opens the subscriber app for that subscriber when Manage is clicked', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    await renderSubscriptions({ subscriptions, membershipsAvailable: true });

    fireEvent(screen.getAllByText('Manage')[0], new CustomEvent('_click'));

    expect(open).toHaveBeenCalledWith(
      'https://subscriber.example.ca/subscriptions/2ef492af-0a16-470b-9ea5-c8bfa7b08a7c',
      '_blank',
      'noopener,noreferrer',
    );
  });

  test('hides the Manage button when the subscriber app URL is unknown', async () => {
    jest
      .mocked(useLinks)
      .mockReturnValue({ environment: null, tenantAdminUrl: null, subscriberAppUrl: null, groups: [] });
    const { container } = await renderSubscriptions({ subscriptions, membershipsAvailable: true });

    expect(container.querySelector('goa-button')).toBeNull();
  });

  test('filters by tenant or subscription type', async () => {
    const { container } = await renderSubscriptions({ subscriptions, membershipsAvailable: true });

    fireEvent(
      container.querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'land titles' } }),
    );

    expect(screen.getByText('Land Titles')).toBeTruthy();
    expect(screen.queryByText('Health Link Alberta')).toBeNull();
  });

  test('narrows the list to one tenant from the tenant dropdown', async () => {
    const { container } = await renderSubscriptions({ subscriptions, membershipsAvailable: true });

    fireEvent(
      container.querySelector('goa-dropdown') as Element,
      new CustomEvent('_change', { detail: { name: 'tenant', value: 'urn:t2' } }),
    );

    expect(screen.getByText('Land Titles')).toBeTruthy();
    expect(screen.queryByText('Health Link Alberta')).toBeNull();
  });

  test('shows a message when no subscription matches the search', async () => {
    const { container } = await renderSubscriptions({ subscriptions, membershipsAvailable: true });

    fireEvent(
      container.querySelector('goa-input') as Element,
      new CustomEvent('_change', { detail: { name: 'search', value: 'no such tenant' } }),
    );

    expect(screen.getByText('No subscriptions match "no such tenant"')).toBeTruthy();
  });

  test('says there are no subscriptions, not that the search found nothing', async () => {
    await renderSubscriptions({ subscriptions: [], membershipsAvailable: true });

    expect(screen.getByText('You have no active subscriptions')).toBeTruthy();
  });

  test('warns when tenant memberships are unavailable, instead of saying there are no subscriptions', async () => {
    await renderSubscriptions({ subscriptions: [], membershipsAvailable: false });

    expect(screen.getByText(/tenant memberships couldn't be loaded/)).toBeTruthy();
    expect(screen.queryByText('You have no active subscriptions')).toBeNull();
  });
});
