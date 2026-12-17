import { act, fireEvent, render, screen } from '@testing-library/react';
import { tenantTokenSource } from '../auditLog/sources';
import type { AuditCatalog, AuditRow } from '../auditLog/types';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useAuditTenants } from '../auditLog/useAuditTenants';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';
import { AuditLog } from './AuditLog';

jest.mock('../auditLog/useAuditLog');
jest.mock('../auditLog/useAuditTenants');
jest.mock('../auditLog/sources');
jest.mock('../useApi');

const session = { platformRole: 'operator' } as SessionResponse;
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
}: { tenantList?: typeof tenants; logState?: Partial<typeof log>; catalog?: AuditCatalog } = {}) {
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
  return render(<AuditLog session={session} />);
}
const lastOptions = () => {
  const calls = jest.mocked(useAuditLog).mock.calls;
  return calls[calls.length - 1][0];
};
const change = (container: HTMLElement, name: string, detail: Record<string, unknown>) =>
  act(() => {
    fireEvent(
      container.querySelector(`[name="${name}"]`) as Element,
      new CustomEvent('_change', { detail: { name, ...detail } }),
    );
  });
const spanOf = (query: { occurredFrom: string; occurredTo: string } | null) =>
  query ? Date.parse(query.occurredTo) - Date.parse(query.occurredFrom) : NaN;

describe('AuditLog', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads every tenant for the last 12 hours by default, 25 at a time', () => {
    renderPage();

    const { tenants: selected, query, pageSize } = lastOptions();
    expect(selected).toEqual(tenants);
    expect(pageSize).toBe(25);
    expect(spanOf(query)).toBe(12 * 3_600_000);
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

  it('names the tenants that failed to load and retries', () => {
    const { container } = renderPage({ logState: { failedTenantIds: ['urn:t2'] } });

    expect(container.querySelector('goa-callout')?.textContent).toContain('Beta');
    fireEvent(screen.getByText('Try again'), new CustomEvent('_click'));
    expect(log.reload).toHaveBeenCalled();
  });

  it('shows the missing role state when no tenant is readable', () => {
    renderPage({ tenantList: [] });

    expect(screen.getByText("You don't have access to Audit Log")).toBeTruthy();
  });

  it('narrows to one tenant', () => {
    const { container } = renderPage();

    change(container, 'audit-tenant', { value: 'urn:t2' });

    expect(lastOptions().tenants).toEqual([{ id: 'urn:t2', name: 'Beta' }]);
  });

  it('passes a severity filter to the query', () => {
    const { container } = renderPage();

    change(container, 'audit-severity', { value: 'critical' });

    expect(lastOptions().query).toEqual(expect.objectContaining({ severity: 'critical' }));
  });

  describe('service or action search', () => {
    const settle = () => act(async () => undefined);
    const type = async (container: HTMLElement, value: string) => {
      change(container, 'audit-search', { value });
      act(() => {
        jest.advanceTimersByTime(400);
      });
      await settle();
    };
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('filters by a whole service when a service name is typed', async () => {
      const { container } = renderPage();
      await settle();

      await type(container, 'Form-Service ');

      expect(lastOptions().query).toEqual(expect.objectContaining({ namespace: 'form-service' }));
      expect(lastOptions().query).not.toHaveProperty('action');
    });

    it('filters by an action, in its service, when an action name is typed', async () => {
      const { container } = renderPage();
      await settle();

      await type(container, 'form-submitted');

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

      await type(container, 'form-submitted');

      expect(lastOptions().query).toEqual(expect.objectContaining({ action: 'form-submitted' }));
      expect(lastOptions().query).not.toHaveProperty('namespace');
    });

    it("says when nothing is called that, and doesn't filter", async () => {
      const { container } = renderPage();
      await settle();

      await type(container, 'login');

      expect(
        container.querySelector('goa-form-item[error="No service or action called \u201clogin\u201d."]'),
      ).not.toBeNull();
      expect(lastOptions().query).not.toHaveProperty('namespace');
      expect(lastOptions().query).not.toHaveProperty('action');
    });

    it('filters by the typed text as an action when the list of actions is unavailable', async () => {
      const { container } = renderPage({ catalog: [] });
      await settle();

      await type(container, 'user.login');

      expect(lastOptions().query).toEqual(expect.objectContaining({ action: 'user.login' }));
      expect(container.querySelector('goa-form-item[error]')).toBeNull();
    });

    it('reads the catalog for the tenants shown', async () => {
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
        Array.from(bar.querySelectorAll('goa-dropdown, goa-input, goa-date-picker'), (control) =>
          control.getAttribute('name'),
        ),
      );

    it('puts tenant, search and time range on the first line, the rest on the second', () => {
      const { container } = renderPage();

      expect(rows(container)).toEqual([
        ['audit-tenant', 'audit-search', 'audit-range'],
        ['audit-severity', 'audit-category'],
      ]);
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

    it('moves the range forward when a filter changes', () => {
      const { container } = renderPage();
      jest.setSystemTime(new Date(LATER));

      change(container, 'audit-severity', { value: 'critical' });

      expect(lastOptions().query?.occurredTo).toBe(LATER);
    });

    it('moves the range forward on Try again', () => {
      renderPage({ logState: { failedTenantIds: ['urn:t2'] } });
      jest.setSystemTime(new Date(LATER));

      act(() => {
        fireEvent(screen.getByText('Try again'), new CustomEvent('_click'));
      });

      expect(lastOptions().query?.occurredTo).toBe(LATER);
      expect(log.reload).toHaveBeenCalled();
    });

    it('keeps the range while nothing changes', () => {
      renderPage();
      jest.setSystemTime(new Date(LATER));

      act(() => {
        jest.advanceTimersByTime(1000);
      });

      expect(lastOptions().query?.occurredTo).toBe(OPENED);
    });
  });

  it('switches to the last 24 hours', () => {
    const { container } = renderPage();

    change(container, 'audit-range', { value: '24h' });

    expect(spanOf(lastOptions().query)).toBe(24 * 3_600_000);
  });

  it('refuses a custom range over 31 days and loads nothing for it', () => {
    const { container } = renderPage();

    change(container, 'audit-range', { value: 'custom' });
    change(container, 'audit-from', { valueStr: '2026-11-01' });
    change(container, 'audit-to', { valueStr: '2026-12-15' });

    expect(lastOptions().query).toBeNull();
    expect(container.querySelector('goa-form-item[error="Choose a range of 31 days or less."]')).not.toBeNull();
  });

  it('asks for dates instead of saying nothing happened while a custom range is incomplete', () => {
    const { container } = renderPage({ logState: { rows: [], hasMore: false } });

    change(container, 'audit-range', { value: 'custom' });
    change(container, 'audit-from', { valueStr: '2026-12-01' });

    expect(screen.getByText('Choose a start and an end date')).toBeTruthy();
    expect(screen.queryByText('No audit events in this period')).toBeNull();
  });
});
