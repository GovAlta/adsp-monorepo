import { render, screen, waitFor } from '@testing-library/react';
import type { SessionResponse } from '../types';
import { fetchTenantFeedback, useReaderTenants } from '../tenantRecords';
import { Feedback } from './Feedback';

jest.mock('../tenantRecords', () => ({
  ...jest.requireActual('../tenantRecords'),
  useReaderTenants: jest.fn(),
  fetchTenantFeedback: jest.fn(),
}));

const tenants = [
  { id: 'urn:t1', name: 'Alpha', realm: 'alpha' },
  { id: 'urn:t2', name: 'Beta', realm: 'beta' },
];

const adminSession: SessionResponse = { authenticated: true, tenants: [], platformRole: 'admin' };
const operatorSession: SessionResponse = { ...adminSession, platformRole: 'operator' };

const respond = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) } as Response);

const readerTenants = (overrides: Partial<ReturnType<typeof useReaderTenants>> = {}) => ({
  tenants: [],
  connected: [],
  loading: false,
  error: null,
  missingRole: false,
  ...overrides,
});

describe('Feedback', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn((url: string) =>
      respond(url === '/api/feedback/tenants' ? { tenants } : { feedback: [], averageRating: 0, availableSites: [] }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.mocked(useReaderTenants).mockReturnValue(readerTenants());
    jest.mocked(fetchTenantFeedback).mockReset();
  });

  describe('as a platform admin', () => {
    it('reads the first tenant once the list loads, and never all tenants at once', async () => {
      render(<Feedback session={adminSession} />);

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/feedback\?.*tenantRealm=alpha/)),
      );
      const feedbackCalls = fetchMock.mock.calls
        .map(([url]) => url as string)
        .filter((url) => url.startsWith('/api/feedback?'));
      expect(feedbackCalls.every((url) => url.includes('tenantRealm='))).toBe(true);
    });

    it('offers no "All Tenants" choice', async () => {
      render(<Feedback session={adminSession} />);

      await screen.findByRole('option', { name: 'Alpha' });
      expect(screen.queryByRole('option', { name: /All Tenants/ })).toBeNull();
    });
  });

  describe('as a platform operator', () => {
    const alpha = { ...tenants[0], roles: ['urn:ads:platform:feedback-service:feedback-reader'] };

    it('reads a tenant where they are a reader with their own tenant token, not through the workspace API', async () => {
      jest.mocked(useReaderTenants).mockReturnValue(readerTenants({ tenants: [alpha], connected: [alpha] }));
      jest.mocked(fetchTenantFeedback).mockResolvedValue([]);

      render(<Feedback session={operatorSession} />);

      await waitFor(() => expect(fetchTenantFeedback).toHaveBeenCalledWith(alpha, 200));
      expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/feedback'))).toBe(false);
      expect(await screen.findByRole('option', { name: 'Alpha' })).toBeTruthy();
    });

    it('says which role is missing when they hold it in no tenant', () => {
      jest.mocked(useReaderTenants).mockReturnValue(readerTenants({ missingRole: true }));

      render(<Feedback session={operatorSession} />);

      expect(screen.getByText("You don't have access to Feedback")).toBeTruthy();
      expect(screen.getByText(/needs the feedback-reader role/)).toBeTruthy();
    });
  });
});
