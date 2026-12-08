import { renderHook, waitFor } from '@testing-library/react';
import { useLinks } from './links';

describe('useLinks', () => {
  const links = {
    environment: 'uat',
    tenantAdminUrl: 'https://tmw.example',
    groups: [
      { id: 'apps', label: 'Apps', icon: '', links: [{ label: 'Tenant Management', href: 'https://tmw.example' }] },
    ],
  };

  it('loads the links once and shares them between components', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(links) });
    global.fetch = fetchMock;

    const first = renderHook(() => useLinks());
    const second = renderHook(() => useLinks());

    await waitFor(() => expect(first.result.current).toEqual(links));
    await waitFor(() => expect(second.result.current).toEqual(links));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/links');
  });
});
