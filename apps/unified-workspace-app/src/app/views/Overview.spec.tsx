import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { tenantTokenSource } from '../auditLog/sources';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useAuditTenants } from '../auditLog/useAuditTenants';
import { useLinks } from '../links';
import type { SessionResponse } from '../types';
import { Overview } from './Overview';

jest.mock('../links');
jest.mock('../auditLog/useAuditTenants');
jest.mock('../auditLog/useAuditLog');
jest.mock('../auditLog/sources');

const baseSession: SessionResponse = {
  authenticated: true,
  user: { sub: 'user-1', email: 'najila.manzoor@gov.ab.ca', name: 'Najila Manzoor' },
  tenants: [],
  platformRole: 'none',
};

const adminSession: SessionResponse = { ...baseSession, platformRole: 'admin' };

const tenants = [
  {
    id: 't1',
    name: 'Platform',
    realm: 'platform',
    status: 'active',
    roles: ['urn:ads:platform:tenant-service:tenant-admin'],
  },
  { id: 't2', name: 'Demo', realm: 'demo', status: 'inactive', roles: [] },
  { id: 't3', name: 'Other', realm: 'other', status: 'active', roles: null },
];

const events = [
  {
    id: 'e1',
    tenantId: 't1',
    occurredAt: new Date().toISOString(),
    namespace: 'form-service',
    action: 'form-submitted',
    severity: 'info',
  },
];

const announcements = [
  { id: 'a1', title: 'Scheduled Maintenance', priority: 'warning', createdAt: new Date().toISOString() },
  { id: 'a2', title: 'Welcome to ADSP', priority: 'info', createdAt: new Date().toISOString() },
];

interface Data {
  tenants?: unknown[];
  events?: unknown[];
  announcements?: unknown[];
  services?: unknown[];
  failing?: string[];
}

const jsonResponse = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const errorResponse = (error: string) => ({ ok: false, status: 502, json: async () => ({ error }) });

const renderOverview = async (session: SessionResponse, data: Data = {}) => {
  const {
    tenants: t = tenants,
    events: e = events,
    announcements: a = announcements,
    services: s = [{}, {}],
    failing = [],
  } = data;
  const fetchMock = jest.fn((url: string) => {
    if (failing.some((prefix) => url.startsWith(prefix))) return Promise.resolve(errorResponse('Request failed'));
    if (url.startsWith('/api/tenants')) return Promise.resolve(jsonResponse({ tenants: t }));
    if (url.startsWith('/api/discovery')) return Promise.resolve(jsonResponse({ services: s }));
    return Promise.resolve(jsonResponse({ announcements: a }));
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  jest.mocked(useAuditTenants).mockReturnValue({
    tenants: [{ id: 't1', name: 'Platform' }],
    source: tenantTokenSource,
    catalog: jest.fn(),
    loading: false,
    error: null,
    reload: jest.fn(),
  });
  jest.mocked(useAuditLog).mockReturnValue({
    rows: e as never,
    loading: false,
    loadingMore: false,
    hasMore: false,
    failedTenantIds: [],
    loadMore: jest.fn(),
    reload: jest.fn(),
  });
  const view = render(<Overview session={session} />);
  await waitFor(() => expect(view.container.querySelector('goa-skeleton')).toBeNull());
  await act(async () => undefined);
  return { ...view, fetchMock };
};

describe('Overview', () => {
  beforeEach(() => {
    jest.mocked(useLinks).mockReturnValue({
      environment: 'adsp-dev',
      tenantAdminUrl: 'https://adsp-dev.gov.ab.ca',
      subscriberAppUrl: null,
      formAdminUrl: null,
      formAppUrl: null,
      groups: [],
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('greets the user by first name', async () => {
    await renderOverview(baseSession);

    expect(screen.getByText('Welcome back, Najila')).toBeTruthy();
  });

  test('labels the tenant metric as My Tenants for non-platform users', async () => {
    await renderOverview(baseSession);

    expect(screen.getAllByText('My Tenants').length).toBeGreaterThan(0);
  });

  test('labels the tenant metric as Total Tenants for platform users', async () => {
    await renderOverview(adminSession);

    expect(screen.getAllByText('Total Tenants').length).toBeGreaterThan(0);
  });

  test('shows the system status chip for platform users', async () => {
    const { container } = await renderOverview(adminSession);

    expect(container.querySelector('goa-badge[content="All Systems Operational"]')).toBeTruthy();
  });

  test('hides the system status chip for non-platform users', async () => {
    const { container } = await renderOverview(baseSession);

    expect(container.querySelector('goa-badge[content="All Systems Operational"]')).toBeNull();
  });

  test('lists the tenants, each realm ID on its own line under a Realm ID label', async () => {
    await renderOverview(baseSession);

    expect(screen.getByText('demo')).toBeTruthy();
    expect(screen.getAllByText('Realm ID').length).toBeGreaterThan(0);
  });

  test('sizes the tenant cards to fit a realm ID on one line', async () => {
    const { container } = await renderOverview(baseSession);

    expect(container.querySelector('goa-grid[minchildwidth="21rem"] .tenant-card')).not.toBeNull();
  });

  test('lists only the tenants the user is a member of, with their access', async () => {
    await renderOverview(adminSession);

    expect(screen.queryByText('other')).toBeNull();
    expect(screen.getByText('Tenant admin')).toBeTruthy();
    expect(screen.getByText('Member')).toBeTruthy();
  });

  test('counts every tenant under Total Tenants for platform users', async () => {
    const { container } = await renderOverview(adminSession);

    const values = Array.from(container.querySelectorAll('.stat-tile__value goa-text'), (v) => v.textContent);
    expect(values.slice(0, 2)).toEqual(['2', '3']);
  });

  test('shows the onboarding empty state when the user has no tenants', async () => {
    await renderOverview(baseSession, { tenants: [] });

    expect(screen.getByText('You are not linked to any ADSP tenants')).toBeTruthy();
  });

  test('opens the tenant admin page in a new tab', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    const { container } = await renderOverview(baseSession);

    fireEvent(container.querySelector('.tenant-card goa-button') as Element, new CustomEvent('_click'));

    expect(open).toHaveBeenCalledWith(
      'https://adsp-dev.gov.ab.ca/admin?realm=platform',
      '_blank',
      'noopener,noreferrer',
    );
  });

  test('hides the Manage button when the tenant admin URL is unknown', async () => {
    jest.mocked(useLinks).mockReturnValue({
      environment: null,
      tenantAdminUrl: null,
      subscriberAppUrl: null,
      formAdminUrl: null,
      formAppUrl: null,
      groups: [],
    });
    const { container } = await renderOverview(baseSession);

    expect(container.querySelector('.tenant-card goa-button')).toBeNull();
  });

  test('shows critical announcements as emergency notifications', async () => {
    const { container } = await renderOverview(baseSession, {
      announcements: [{ ...announcements[0], priority: 'critical' }],
    });

    expect(container.querySelector('goa-notification[type="emergency"]')).toBeTruthy();
  });

  test('shows the latest critical announcement title in the banner', async () => {
    await renderOverview(baseSession, {
      announcements: [{ ...announcements[0], priority: 'critical' }],
    });

    expect(screen.getByText(': Scheduled Maintenance')).toBeTruthy();
  });

  test('groups multiple critical announcements into a single notification', async () => {
    const { container } = await renderOverview(baseSession, {
      announcements: [
        { ...announcements[0], id: 'c1', priority: 'critical' },
        { ...announcements[1], id: 'c2', priority: 'critical' },
      ],
    });

    expect(container.querySelectorAll('goa-notification[type="emergency"]')).toHaveLength(1);
    expect(screen.getByText('2 critical announcements')).toBeTruthy();
  });

  test('shows the critical banner even when the announcement was already acknowledged', async () => {
    localStorage.setItem('uw.announcements.acknowledged', JSON.stringify(['c1']));
    const { container } = await renderOverview(baseSession, {
      announcements: [{ ...announcements[0], id: 'c1', priority: 'critical' }],
    });

    expect(container.querySelector('goa-notification[type="emergency"]')).toBeTruthy();
  });

  test('does not show warning announcements as notifications', async () => {
    const { container } = await renderOverview(baseSession, { announcements: [announcements[0]] });

    expect(container.querySelector('goa-notification')).toBeNull();
  });

  test('does not show info announcements as notifications', async () => {
    const { container } = await renderOverview(baseSession, { announcements: [announcements[1]] });

    expect(container.querySelector('goa-notification')).toBeNull();
  });

  test('lists announcements under platform updates', async () => {
    await renderOverview(baseSession);

    expect(screen.getByText('Welcome to ADSP')).toBeTruthy();
  });

  test('shows the total announcement count next to Platform Updates', async () => {
    const { container } = await renderOverview(baseSession);

    expect(within(container.querySelector('.overview__secondary') as HTMLElement).getByText('(2)')).toBeTruthy();
  });

  test('hides the count next to Platform Updates when there are no announcements', async () => {
    const { container } = await renderOverview(baseSession, { announcements: [] });

    expect(within(container.querySelector('.overview__secondary') as HTMLElement).queryByText(/^\(\d+\)$/)).toBeNull();
  });

  test('shows recent activity events', async () => {
    await renderOverview(adminSession);

    expect(screen.getByText('form-service')).toBeTruthy();
  });

  test('shows the tenant name and action, never an actor', async () => {
    const { container } = await renderOverview(baseSession);

    expect(container.querySelector('.activity-list__text goa-text')?.textContent).toBe('Platform · form-submitted');
  });

  test('reads the tenant list once, sharing it with Recent Activity', async () => {
    const { fetchMock } = await renderOverview(baseSession);

    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/tenants'))).toHaveLength(1);
    expect(useAuditTenants).toHaveBeenLastCalledWith(
      baseSession,
      expect.objectContaining({ data: { tenants: tenants } }),
      expect.anything(),
    );
  });

  test("reads Recent Activity from the user's own tenants only, even for a platform admin", async () => {
    await renderOverview(adminSession);

    expect(useAuditTenants).toHaveBeenLastCalledWith(adminSession, expect.anything(), { ownTenantsOnly: true });
  });

  test('reads the newest 10 from the last 24 hours', async () => {
    await renderOverview(baseSession);

    const calls = jest.mocked(useAuditLog).mock.calls;
    const { query, pageSize } = calls[calls.length - 1][0];
    expect(pageSize).toBe(10);
    expect(query && Date.parse(query.occurredTo) - Date.parse(query.occurredFrom)).toBe(24 * 3_600_000);
  });

  test('shows the recent activity empty state when there are no events', async () => {
    await renderOverview(adminSession, { events: [] });

    expect(screen.getByText('No recent activity across your tenants')).toBeTruthy();
  });

  test('shows the recent activity empty state to non-platform users', async () => {
    await renderOverview(baseSession, { events: [] });

    expect(screen.getByText('No recent activity across your tenants')).toBeTruthy();
  });

  test('shows an error instead of the empty tenant state when tenants fail to load', async () => {
    await renderOverview(adminSession, { failing: ['/api/tenants'] });

    expect(screen.queryByText('You are not linked to any ADSP tenants')).toBeNull();
  });

  test('shows the tenant load error message', async () => {
    const { container } = await renderOverview(adminSession, { failing: ['/api/tenants'] });

    expect(container.querySelector('goa-callout[type="emergency"]')?.textContent).toContain('Request failed');
  });

  test('shows a dash instead of a count when tenants fail to load', async () => {
    const { container } = await renderOverview(adminSession, { failing: ['/api/tenants'] });

    expect(container.querySelectorAll('.stat-tile__value goa-text')[0].textContent).toBe('–');
  });

  test('links to the full audit log for platform users', async () => {
    await renderOverview(adminSession);

    expect(screen.getByText('Full audit log')).toBeTruthy();
  });

  test('does not link to the audit log for non-platform users', async () => {
    await renderOverview(baseSession);

    expect(screen.queryByText('Full audit log')).toBeNull();
  });

  test('opens the documentation from the recent activity empty state', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    await renderOverview(baseSession, { events: [] });
    const button = screen.getByText('View Documentation').closest('goa-button') as Element;

    fireEvent(button, new CustomEvent('_click'));

    expect(open).toHaveBeenCalledWith('https://govalta.github.io/adsp-monorepo', '_blank', 'noopener,noreferrer');
  });
});
