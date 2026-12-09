import { renderHook, waitFor } from '@testing-library/react';
import { useUnreadAnnouncements } from './useUnreadAnnouncements';

const LAST_SEEN_KEY = 'uw.announcements.lastSeen';

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600000).toISOString();

const mockAnnouncements = (announcements: Array<{ priority: string; createdAt: string }>) => {
  const fetchMock = jest.fn().mockResolvedValue({ json: async () => ({ announcements }) });
  global.fetch = fetchMock;
  return fetchMock;
};

describe('useUnreadAnnouncements', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('counts warning and critical announcements that have not been seen', async () => {
    mockAnnouncements([
      { priority: 'warning', createdAt: hoursAgo(2) },
      { priority: 'critical', createdAt: hoursAgo(1) },
    ]);

    const { result } = renderHook(() => useUnreadAnnouncements('overview'));

    await waitFor(() => expect(result.current).toBe(2));
  });

  test('ignores info announcements', async () => {
    const fetchMock = mockAnnouncements([{ priority: 'info', createdAt: hoursAgo(1) }]);

    const { result } = renderHook(() => useUnreadAnnouncements('overview'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    expect(result.current).toBe(0);
  });

  test('ignores announcements created before they were last seen', async () => {
    localStorage.setItem(LAST_SEEN_KEY, hoursAgo(1));
    const fetchMock = mockAnnouncements([{ priority: 'warning', createdAt: hoursAgo(2) }]);

    const { result } = renderHook(() => useUnreadAnnouncements('overview'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    expect(result.current).toBe(0);
  });

  test('counts announcements created after they were last seen', async () => {
    localStorage.setItem(LAST_SEEN_KEY, hoursAgo(3));
    mockAnnouncements([{ priority: 'warning', createdAt: hoursAgo(2) }]);

    const { result } = renderHook(() => useUnreadAnnouncements('overview'));

    await waitFor(() => expect(result.current).toBe(1));
  });

  test('marks announcements as seen when the announcements page is open', async () => {
    mockAnnouncements([{ priority: 'warning', createdAt: hoursAgo(1) }]);

    const { result } = renderHook(() => useUnreadAnnouncements('announcements'));

    await waitFor(() => expect(localStorage.getItem(LAST_SEEN_KEY)).not.toBeNull());
    expect(result.current).toBe(0);
  });

  test('stays at zero when the request fails', async () => {
    const fetchMock = jest.fn().mockRejectedValue(new Error('network'));
    global.fetch = fetchMock;

    const { result } = renderHook(() => useUnreadAnnouncements('overview'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    expect(result.current).toBe(0);
  });
});
