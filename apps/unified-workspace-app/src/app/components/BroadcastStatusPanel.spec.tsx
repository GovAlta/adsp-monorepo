import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BroadcastStatusPanel } from './BroadcastStatusPanel';

const jsonResponse = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

const renderPanel = async (response: ReturnType<typeof jsonResponse>) => {
  const fetchMock = jest.fn().mockResolvedValue(response);
  global.fetch = fetchMock;
  const view = render(<BroadcastStatusPanel announcementId="ann-1" />);
  await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
  await act(async () => undefined);
  return { ...view, fetchMock };
};

describe('BroadcastStatusPanel', () => {
  test('reads the status of the announcement it is for', async () => {
    const { fetchMock } = await renderPanel(jsonResponse({ tenants: [] }));

    expect(fetchMock).toHaveBeenCalledWith('/api/announcements/ann-1/broadcast-status');
  });

  test('shows each tenant with the badge of its delivery status', async () => {
    const { container } = await renderPanel(
      jsonResponse({
        tenants: [
          { id: 't1', name: 'Alpha', status: 'sent' },
          { id: 't2', name: 'Beta', status: 'failed' },
          { id: 't3', name: 'Gamma', status: 'pending' },
          { id: 't4', name: 'Delta', status: 'no-email' },
        ],
      }),
    );

    const rows = Array.from(container.querySelectorAll('tbody tr')).map((row) => [
      row.querySelector('td')?.textContent,
      row.querySelector('goa-badge')?.getAttribute('content'),
      row.querySelector('goa-badge')?.getAttribute('type'),
    ]);
    expect(rows).toEqual([
      ['Alpha', 'Sent', 'success'],
      ['Beta', 'Failed', 'emergency'],
      ['Gamma', 'Pending', 'information'],
      ['Delta', 'No email on file', 'important'],
    ]);
  });

  test('shows the reason when the status cannot be read', async () => {
    await renderPanel(jsonResponse({ error: 'Your account does not have permission.' }, false));

    expect(screen.getByText('Your account does not have permission.')).toBeTruthy();
  });

  test('reads the status again on Refresh status', async () => {
    const { fetchMock } = await renderPanel(jsonResponse({ tenants: [] }));

    await act(async () => {
      fireEvent(screen.getByText('Refresh status'), new CustomEvent('_click'));
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
