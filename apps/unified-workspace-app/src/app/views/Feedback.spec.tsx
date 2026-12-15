import { render, screen, waitFor } from '@testing-library/react';
import { Feedback } from './Feedback';

const tenants = [
  { id: 'urn:t1', name: 'Alpha', realm: 'alpha' },
  { id: 'urn:t2', name: 'Beta', realm: 'beta' },
];

const respond = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) } as Response);

describe('Feedback', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn((url: string) =>
      respond(url === '/api/feedback/tenants' ? { tenants } : { feedback: [], averageRating: 0, availableSites: [] }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('reads the first tenant once the list loads, and never all tenants at once', async () => {
    render(<Feedback />);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/feedback\?.*tenantRealm=alpha/)),
    );
    const feedbackCalls = fetchMock.mock.calls
      .map(([url]) => url as string)
      .filter((url) => url.startsWith('/api/feedback?'));
    expect(feedbackCalls.every((url) => url.includes('tenantRealm='))).toBe(true);
  });

  it('offers no "All Tenants" choice', async () => {
    render(<Feedback />);

    await screen.findByRole('option', { name: 'Alpha' });
    expect(screen.queryByRole('option', { name: /All Tenants/ })).toBeNull();
  });
});
