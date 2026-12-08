import { render, screen, waitFor } from '@testing-library/react';
import type { SessionResponse } from '../types';
import { Services } from './Services';

const session: SessionResponse = {
  authenticated: true,
  user: { sub: 'user-1', email: 'pat@gov.ab.ca', name: 'Pat' },
  platformRoles: [],
  tenants: [],
  shell: 'authenticated',
  platformRole: 'none',
};

describe('Services', () => {
  const fetchMock = jest.fn((url: string) =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: async () => (url.startsWith('/api/services/adoption') ? { rows: [], tenantCount: 0 } : { services: [] }),
    }),
  );

  beforeEach(() => {
    fetchMock.mockClear();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  test('shows a regular user the services directory without the cross-tenant adoption matrix', async () => {
    render(<Services session={session} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/discovery?source=real'));
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain('/api/services/adoption');
    expect(screen.queryByText('Service Adoption')).toBeNull();
  });

  test('shows a platform user the adoption matrix', async () => {
    render(<Services session={{ ...session, platformRole: 'operator' }} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/services/adoption'));
    expect(screen.getByText('Service Adoption')).toBeTruthy();
  });
});
