import { act, fireEvent, render, screen } from '@testing-library/react';
import { tenantTokenSource } from '../auditLog/sources';
import type { AuditCatalog, AuditQuery, AuditRow } from '../auditLog/types';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useAuditTenants } from '../auditLog/useAuditTenants';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';
import { AuditLog } from './AuditLog';

jest.mock('../auditLog/useAuditLog');
jest.mock('../auditLog/useAuditTenants');
jest.mock('../auditLog/sources');
jest.mock('../useApi');

const session = { platformRole: 'operator', workspaceActorId: 'workspace-account' } as SessionResponse;
const tenants = [
  { id: 'urn:t1', name: 'Alpha' },
  { id: 'urn:t2', name: 'Beta' },
];
const row: AuditRow = {
  id: 'e1',
  tenantId: 'urn:t1',
  occurredAt: '2026-12-15T10:00:00.000Z',
  namespace: 'form-service',
  action: 'form-submitted',
  severity: 'warning',
  actor: 'pat@gov.ab.ca',
};
const log = {
  rows: [row],
  loading: false,
  loadingMore: false,
  hasMore: true,
  failedTenantIds: [] as string[],
  loadMore: jest.fn(),
  reload: jest.fn(),
};

const catalogSource = jest.fn();

function renderPage({
  tenantList = tenants,
  logState = {},
  catalog = [{ namespace: 'form-service', actions: ['form-deleted', 'form-submitted'] }],
  pageSession = session,
}: {
  tenantList?: typeof tenants;
  logState?: Partial<typeof log>;
  catalog?: AuditCatalog;
  pageSession?: SessionResponse;
} = {}) {
  catalogSource.mockResolvedValue(catalog);
  jest.mocked(useAuditTenants).mockReturnValue({
    tenants: tenantList,
    source: tenantTokenSource,
    catalog: catalogSource,
    loading: false,
    error: null,
    reload: jest.fn(),
  });
  jest.mocked(useAuditLog).mockReturnValue({ ...log, ...logState });
  return render(<AuditLog session={pageSession} />);
}
const lastOptions = () => {
  const calls = jest.mocked(useAuditLog).mock.calls;
  return calls[calls.length - 1][0];
};
const lastQuery = () => lastOptions().query as AuditQuery | null;
const change = (container: HTMLElement, name: string, detail: Record<string, unknown>) =>
  act(() => {
    fireEvent(
      container.querySelector(`[name="${name}"]`) as Element,
      new CustomEvent('_change', { detail: { name, ...detail } }),
    );
  });
const filter = () =>
  act(() => {
    fireEvent(screen.getByText('Filter'), new CustomEvent('_click'));
  });
const spanOf = (query: { occurredFrom: string; occurredTo: string } | null) =>
  query ? Date.parse(query.occurredTo) - Date.parse(query.occurredFrom) : NaN;
const HOUR = 3_600_000;

describe('AuditLog', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads every tenant for the last 12 hours by default, 25 at a time', () => {
    renderPage();

    const { tenants: selected, pageSize } = lastOptions();
    expect(selected).toEqual(tenants);
    expect(pageSize).toBe(25);
    expect(spanOf(lastQuery())).toBe(12 * HOUR);
  });

  it('reads the tenant list and hands it to the audit tenants', () => {
    const tenantList = { data: { tenants: [] }, loading: false, error: null, reload: jest.fn() };
    jest.mocked(useApi).mockReturnValue(tenantList);

    renderPage();

    expect(useApi).toHaveBeenCalledWith('/api/tenants?pageSize=1000');
    expect(useAuditTenants).toHaveBeenLastCalledWith(session, tenantList);
  });

  it('shows the timestamp, tenant, actor, service, action and severity', () => {
    const { container } = renderPage();

    expect(Array.from(container.querySelectorAll('thead th'), (th) => th.textContent)).toEqual([
      'Timestamp',
      'Tenant',
      'Actor',
      'Service',
      'Action',
      'Severity',
    ]);
    expect(container.querySelector('tbody')?.textContent).toContain('Alpha');
    expect(container.querySelector('tbody')?.textContent).toContain('pat@gov.ab.ca');
    expect(screen.getByText('form-submitted')).toBeTruthy();
    expect(container.querySelector('tbody goa-badge')?.getAttribute('content')).toBe('WARNING');
  });

  it('says how many events are shown and that more are available, and loads 25 more', () => {
    renderPage();

    expect(screen.getByText('Showing 1 event · More available')).toBeTruthy();
    fireEvent(screen.getByText('Load 25 more'), new CustomEvent('_click'));
    expect(log.loadMore).toHaveBeenCalled();
  });

  it('says when there are no more events', () => {
    renderPage({ logState: { hasMore: false } });

    expect(screen.queryByText('Load 25 more')).toBeNull();
    expect(screen.getByText('No more events in this period')).toBeTruthy();
  });

  it('shows the empty state when nothing happened in the period', () => {
    renderPage({ logState: { rows: [], hasMore: false } });

    expect(screen.getByText('No audit events in this period')).toBeTruthy();
  });

  it("says audit events couldn't be loaded, without the empty state, when every tenant failed", () => {
    const { container } = renderPage({ logState: { rows: [], hasMore: false, failedTenantIds: ['urn:t1', 'urn:t2'] } });

    expect(container.querySelector('goa-callout')?.getAttribute('heading')).toBe("Audit events couldn't be loaded");
    expect(screen.queryByText('No audit events in this period')).toBeNull();
  });

  it('says some tenants could not be read and retries', () => {
    const { container } = renderPage({ logState: { failedTenantIds: ['urn:t2'] } });

    expect(container.querySelector('goa-callout')?.textContent).toContain(
      "Some tenants couldn't be read, so the list may be incomplete.",
    );
    fireEvent(screen.getByText('Try again'), new CustomEvent('_click'));
    expect(log.reload).toHaveBeenCalled();
  });

  it('shows the missing role state when no tenant is readable', () => {
    renderPage({ tenantList: [] });

    expect(screen.getByText("You don't have access to Audit Log")).toBeTruthy();
  });

  describe('Filter', () => {
    it('reads nothing new until Filter is pressed', () => {
      const { container } = renderPage();

      change(container, 'audit-severity', { value: 'critical' });
      expect(lastOptions().query).not.toHaveProperty('severity');

      filter();
      expect(lastOptions().query).toEqual(expect.objectContaining({ severity: 'critical' }));
    });

    it('narrows to one tenant', () => {
      const { container } = renderPage();

      change(container, 'audit-tenant', { value: 'urn:t2' });
      filter();

      expect(lastOptions().tenants).toEqual([{ id: 'urn:t2', name: 'Beta' }]);
    });

    it('switches to the last 24 hours', () => {
      const { container } = renderPage();

      change(container, 'audit-range', { value: '24h' });
      filter();

      expect(spanOf(lastQuery())).toBe(24 * HOUR);
    });

    it('applies the filters when Enter is pressed in the search box', async () => {
      const { container } = renderPage();
      await act(async () => undefined);

      change(container, 'audit-search', { value: 'form-service' });
      act(() => {
        fireEvent(
          container.querySelector('[name="audit-search"]') as Element,
          new CustomEvent('_keyPress', { detail: { name: 'audit-search', value: 'form-service', key: 'Enter' } }),
        );
      });

      expect(lastOptions().query).toEqual(expect.objectContaining({ namespace: 'form-service' }));
    });

    it('keeps the results and says why when a custom range is over 31 days', () => {
      const { container } = renderPage();

      change(container, 'audit-range', { value: 'custom' });
      change(container, 'audit-from', { valueStr: '2026-11-01' });
      change(container, 'audit-to', { valueStr: '2026-12-15' });
      filter();

      expect(spanOf(lastQuery())).toBe(12 * HOUR);
      expect(container.querySelector('goa-form-item[error="Choose a range of 31 days or less."]')).not.toBeNull();
    });

    it('asks for both dates when Filter is pressed with a custom range half filled', () => {
      const { container } = renderPage();

      change(container, 'audit-range', { value: 'custom' });
      change(container, 'audit-from', { valueStr: '2026-12-01' });
      filter();

      expect(spanOf(lastQuery())).toBe(12 * HOUR);
      expect(container.querySelector('goa-form-item[error="Choose a start and an end date."]')).not.toBeNull();
    });
  });

  describe("the workspace's own audit reads", () => {
    const excluded = () => lastQuery()?.excludeActions?.split(',');

    it('leaves out only the audit reads the workspace made', () => {
      renderPage();

      expect(excluded()).toEqual(['audit-service:events.list-all', 'audit-service:events.list']);
      expect(lastQuery()?.excludeActionsBy).toBe('workspace-account');
    });

    it("leaves nothing out when the workspace's actor isn't known", () => {
      renderPage({ pageSession: { ...session, workspaceActorId: undefined } });

      expect(lastQuery()).not.toHaveProperty('excludeActions');
      expect(lastQuery()).not.toHaveProperty('excludeActionsBy');
    });

    it('shows them once asked, when Filter is pressed', () => {
      const { container } = renderPage();

      change(container, 'audit-show-reads', { checked: true });
      expect(excluded()).toBeDefined();

      filter();
      expect(excluded()).toBeUndefined();
      expect(lastQuery()).not.toHaveProperty('excludeActionsBy');
    });

    it('shows an action searched for by name, even an audit read', async () => {
      const { container } = renderPage({ catalog: [{ namespace: 'audit-service', actions: ['events.list-all'] }] });
      await act(async () => undefined);

      change(container, 'audit-search', { value: 'events.list-all' });
      filter();

      expect(lastQuery()).toEqual(expect.objectContaining({ action: 'events.list-all' }));
      expect(excluded()).toBeUndefined();
    });
  });

  describe('service or action search', () => {
    const settle = () => act(async () => undefined);
    const search = async (container: HTMLElement, value: string) => {
      change(container, 'audit-search', { value });
      filter();
      await settle();
    };

    it('filters by a whole service when a service name is entered', async () => {
      const { container } = renderPage();
      await settle();

      await search(container, 'Form-Service ');

      expect(lastOptions().query).toEqual(expect.objectContaining({ namespace: 'form-service' }));
      expect(lastOptions().query).not.toHaveProperty('action');
    });

    it('filters by an action, in its service, when an action name is entered', async () => {
      const { container } = renderPage();
      await settle();

      await search(container, 'form-submitted');

      expect(lastOptions().query).toEqual(
        expect.objectContaining({ namespace: 'form-service', action: 'form-submitted' }),
      );
    });

    it('filters by action name alone when several services have that action', async () => {
      const { container } = renderPage({
        catalog: [
          { namespace: 'form-service', actions: ['form-submitted'] },
          { namespace: 'case-service', actions: ['form-submitted'] },
        ],
      });
      await settle();

      await search(container, 'form-submitted');

      expect(lastOptions().query).toEqual(expect.objectContaining({ action: 'form-submitted' }));
      expect(lastOptions().query).not.toHaveProperty('namespace');
    });

    it("says when nothing is called that, and doesn't read", async () => {
      const { container } = renderPage();
      await settle();
      const reads = jest.mocked(useAuditLog).mock.calls.length;
      const before = lastOptions().query;

      await search(container, 'login');

      expect(container.querySelector('goa-form-item[error="No service or action called “login”."]')).not.toBeNull();
      expect(
        jest
          .mocked(useAuditLog)
          .mock.calls.slice(reads)
          .every(([options]) => options.query === before),
      ).toBe(true);
    });

    it('filters by the entered text as an action when the list of actions is unavailable', async () => {
      const { container } = renderPage({ catalog: [] });
      await settle();

      await search(container, 'user.login');

      expect(lastOptions().query).toEqual(expect.objectContaining({ action: 'user.login' }));
      expect(container.querySelector('goa-form-item[error]')).toBeNull();
    });

    it('reads the catalog for the tenants chosen', async () => {
      const { container } = renderPage();
      await settle();

      change(container, 'audit-tenant', { value: 'urn:t2' });
      await settle();

      expect(catalogSource).toHaveBeenLastCalledWith([{ id: 'urn:t2', name: 'Beta' }]);
    });
  });

  describe('layout', () => {
    const rows = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('.filter-bar'), (bar) =>
        Array.from(
          bar.querySelectorAll('goa-dropdown, goa-input, goa-date-picker, goa-checkbox, goa-button'),
          (control) => control.getAttribute('name') ?? control.textContent,
        ),
      );

    it('puts tenant, search and time range first, then severity, category and Filter, then the view events box', () => {
      const { container } = renderPage();

      expect(rows(container)).toEqual([
        ['audit-tenant', 'audit-search', 'audit-range'],
        ['audit-severity', 'audit-category', 'Filter'],
        ['audit-show-reads'],
      ]);
      expect(container.querySelector('goa-checkbox[name="audit-show-reads"]')?.getAttribute('text')).toBe(
        'Show audit view events from AUW',
      );
    });

    it('adds the custom dates after the time range, as calendar pickers', () => {
      const { container } = renderPage();

      change(container, 'audit-range', { value: 'custom' });

      expect(rows(container)[0]).toEqual(['audit-tenant', 'audit-search', 'audit-range', 'audit-from', 'audit-to']);
      expect(container.querySelector('goa-date-picker[name="audit-from"]')?.getAttribute('type')).not.toBe('input');
    });
  });

  describe('preset ranges end now', () => {
    const OPENED = '2026-12-16T09:00:00.000Z';
    const LATER = '2026-12-16T11:00:00.000Z';
    beforeEach(() => jest.useFakeTimers({ now: new Date(OPENED) }));
    afterEach(() => jest.useRealTimers());

    it('moves the range forward when Filter is pressed', () => {
      renderPage();
      jest.setSystemTime(new Date(LATER));

      filter();

      expect(lastQuery()?.occurredTo).toBe(LATER);
    });

    it('moves the range forward on Try again', () => {
      renderPage({ logState: { failedTenantIds: ['urn:t2'] } });
      jest.setSystemTime(new Date(LATER));

      act(() => {
        fireEvent(screen.getByText('Try again'), new CustomEvent('_click'));
      });

      expect(lastQuery()?.occurredTo).toBe(LATER);
      expect(log.reload).toHaveBeenCalled();
    });

    it('keeps the range while nothing changes', () => {
      renderPage();
      jest.setSystemTime(new Date(LATER));

      act(() => {
        jest.advanceTimersByTime(1000);
      });

      expect(lastQuery()?.occurredTo).toBe(OPENED);
    });
  });
});
