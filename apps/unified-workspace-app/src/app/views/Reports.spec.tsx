import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLinks } from '../links';
import type { SessionResponse } from '../types';
import { Reports } from './Reports';

jest.mock('../links');

const session: SessionResponse = {
  authenticated: true,
  user: { sub: 'user-1', email: 'pat@gov.ab.ca', name: 'Pat' },
  tenants: [],
  platformRole: 'none',
};

const tenants = [
  { id: 'urn:t1', name: 'Alpha', realm: 'alpha', status: 'active', roles: [] },
  { id: 'urn:t2', name: 'Gamma', realm: 'gamma', status: 'active', roles: null },
  { id: 'urn:t3', name: 'Deleted Co', realm: 'deleted-co', status: 'deleted', roles: [] },
];

const linksTo = (tenantMetricsUrl: string | null) =>
  jest.mocked(useLinks).mockReturnValue({
    environment: 'adsp-dev',
    tenantAdminUrl: null,
    subscriberAppUrl: null,
    tenantMetricsUrl,
    groups: [],
  });

const renderReports = async (sessionOverride: Partial<SessionResponse> = {}) => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ tenants }) }) as unknown as typeof fetch;
  const view = render(<Reports session={{ ...session, ...sessionOverride }} />);
  await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
  return view;
};

const buttons = (container: HTMLElement, label: string) =>
  Array.from(container.querySelectorAll('goa-button')).filter((button) => button.textContent === label);

describe('Reports', () => {
  beforeEach(() => linksTo('https://metrics.example'));

  test("opens a member tenant's usage dashboard through the tenant metrics gateway", async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    const { container } = await renderReports();

    fireEvent(buttons(container, 'Open usage dashboard')[0], new CustomEvent('_click'));

    expect(open).toHaveBeenCalledWith(
      'https://metrics.example/gateway/open?tenant=urn%3At1',
      '_blank',
      'noopener,noreferrer',
    );
  });

  test('lists only the active tenants the user is a member of', async () => {
    const { container } = await renderReports();

    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.queryByText('Gamma')).toBeNull();
    expect(screen.queryByText('Deleted Co')).toBeNull();
    expect(buttons(container, 'Open usage dashboard')).toHaveLength(1);
  });

  test("says the dashboards aren't available where the gateway isn't set up", async () => {
    linksTo(null);
    const { container } = await renderReports();

    expect(screen.getByText("Usage dashboards aren't available in this environment yet.")).toBeTruthy();
    expect(buttons(container, 'Open usage dashboard')).toHaveLength(0);
  });

  test('shows PDF reports to platform users only', async () => {
    const tabs = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('goa-tab')).map((tab) => tab.getAttribute('heading'));

    const user = await renderReports();
    expect(tabs(user.container)).toEqual([]);
    expect(global.fetch).not.toHaveBeenCalledWith('/api/reports/tenants');
    user.unmount();

    const operator = await renderReports({ platformRole: 'operator' });
    expect(tabs(operator.container)).toEqual(['Tenant Usage', 'PDF Reports']);
  });
});
