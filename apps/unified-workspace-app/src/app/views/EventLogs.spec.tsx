import { act, fireEvent, render, screen } from '@testing-library/react';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useLogTenants } from '../auditLog/useLogTenants';
import { adminEventSource, tenantTokenEventSource } from '../eventLog/sources';
import type { EventQuery, EventRow } from '../eventLog/types';
import type { SessionResponse } from '../types';
import { EventLogs } from './EventLogs';

jest.mock('../auditLog/useAuditLog');
jest.mock('../auditLog/useLogTenants');
jest.mock('../eventLog/sources');
jest.mock('../useApi');

const HOUR = 3_600_000;
const session = { platformRole: 'operator' } as SessionResponse;
const tenants = [
  { id: 'urn:t1', name: 'Alpha' },
  { id: 'urn:t2', name: 'Beta' },
];
const row: EventRow = {
  id: ':0',
  tenantId: 'urn:t1',
  occurredAt: '2026-12-15T10:00:00.000Z',
  namespace: 'form-service',
  name: 'form-submitted',
  correlationId: 'submission-1',
};
const log = {
  rows: [row] as EventRow[],
  loading: false,
  loadingMore: false,
  hasMore: true,
  failedTenantIds: [] as string[],
  loadMore: jest.fn(),
  reload: jest.fn(),
};

function renderPage({
  tenantList = tenants,
  admin = false,
  logState = {},
}: { tenantList?: typeof tenants; admin?: boolean; logState?: Partial<typeof log> } = {}) {
  jest
    .mocked(useLogTenants)
    .mockReturnValue({ tenants: tenantList, admin, loading: false, error: null, reload: jest.fn() });
  jest.mocked(useAuditLog).mockReturnValue({ ...log, ...logState } as never);
  return render(<EventLogs session={session} />);
}
const lastOptions = () => jest.mocked(useAuditLog).mock.calls.at(-1)![0];
const lastQuery = () => lastOptions().query as EventQuery | null;
const spanOf = (query: EventQuery | null) =>
  query ? Date.parse(query.occurredTo) - Date.parse(query.occurredFrom) : NaN;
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
const pressEnter = (container: HTMLElement, name: string, value: string) =>
  act(() => {
    fireEvent(
      container.querySelector(`[name="${name}"]`) as Element,
      new CustomEvent('_keyPress', { detail: { name, value, key: 'Enter' } }),
    );
  });

describe('EventLogs', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reads every readable tenant for the last 12 hours, 25 at a time, with their tenant tokens', () => {
    renderPage();

    const { tenants: selected, pageSize, source } = lastOptions();
    expect(selected).toEqual(tenants);
    expect(pageSize).toBe(25);
    expect(source).toBe(tenantTokenEventSource);
    expect(spanOf(lastQuery())).toBe(12 * HOUR);
  });

  it('reads through the workspace service for a platform admin', () => {
    const { container } = renderPage({ admin: true });

    expect(lastOptions().source).toBe(adminEventSource);
    expect(container.querySelector('goa-dropdown-item[value=""]')?.getAttribute('label')).toBe('All tenants');
  });

  it('shows the time, tenant, service, event and correlation ID of each event', () => {
    const { container } = renderPage({ logState: { rows: [row, { ...row, id: ':1', correlationId: undefined }] } });

    expect(Array.from(container.querySelectorAll('thead th'), (th) => th.textContent)).toEqual([
      'Timestamp',
      'Tenant',
      'Service',
      'Event',
      'Correlation ID',
    ]);
    const cells = Array.from(container.querySelectorAll('tbody tr'), (tr) =>
      Array.from(tr.querySelectorAll('td'), (td) => td.textContent).slice(1),
    );
    expect(cells).toEqual([
      ['Alpha', 'form-service', 'form-submitted', 'submission-1'],
      ['Alpha', 'form-service', 'form-submitted', '–'],
    ]);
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

    expect(screen.getByText('No events in this period')).toBeTruthy();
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

    expect(screen.getByText("You don't have access to Event Logs")).toBeTruthy();
  });

  describe('Filter', () => {
    it('reads nothing new until Filter is pressed', () => {
      const { container } = renderPage();

      change(container, 'events-search', { value: 'form-service' });
      expect(lastQuery()?.namespace).toBeUndefined();

      filter();
      expect(lastQuery()).toEqual(expect.objectContaining({ namespace: 'form-service' }));
      expect(lastQuery()?.name).toBeUndefined();
    });

    it('narrows to one tenant', () => {
      const { container } = renderPage();

      change(container, 'events-tenant', { value: 'urn:t2' });
      filter();

      expect(lastOptions().tenants).toEqual([{ id: 'urn:t2', name: 'Beta' }]);
    });

    it('reads one event of a service written as service:event', () => {
      const { container } = renderPage();

      change(container, 'events-search', { value: ' form-service:form-submitted ' });
      filter();

      expect(lastQuery()).toEqual(expect.objectContaining({ namespace: 'form-service', name: 'form-submitted' }));
    });

    it('applies the filters when Enter is pressed in the correlation ID box', () => {
      const { container } = renderPage();

      change(container, 'events-correlation', { value: 'submission-1' });
      pressEnter(container, 'events-correlation', 'submission-1');

      expect(lastQuery()).toEqual(expect.objectContaining({ correlationId: 'submission-1' }));
    });

    it('switches to the last 24 hours', () => {
      const { container } = renderPage();

      change(container, 'events-range', { value: '24h' });
      filter();

      expect(spanOf(lastQuery())).toBe(24 * HOUR);
    });

    it('keeps the results and says why when a custom range is over 31 days', () => {
      const { container } = renderPage();

      change(container, 'events-range', { value: 'custom' });
      change(container, 'events-from', { valueStr: '2026-11-01' });
      change(container, 'events-to', { valueStr: '2026-12-15' });
      filter();

      expect(spanOf(lastQuery())).toBe(12 * HOUR);
      expect(container.querySelector('goa-form-item[error]')?.getAttribute('error')).toBe(
        'Choose a range of 31 days or less.',
      );
    });

    it('asks for both dates when Filter is pressed with a custom range half filled', () => {
      const { container } = renderPage();

      change(container, 'events-range', { value: 'custom' });
      change(container, 'events-from', { valueStr: '2026-12-01' });
      filter();

      expect(spanOf(lastQuery())).toBe(12 * HOUR);
      expect(container.querySelector('goa-form-item[error]')?.getAttribute('error')).toBe(
        'Choose a start and an end date.',
      );
    });
  });

  it('labels every filter for screen readers and ends with Filter', () => {
    const { container } = renderPage();

    const labels = Array.from(container.querySelectorAll('.filter-bar goa-dropdown, .filter-bar goa-input'), (el) =>
      el.getAttribute('arialabel'),
    );
    expect(labels).toEqual(['Tenant', 'Service or event', 'Time range', 'Correlation ID']);
    const lastRow = Array.from(container.querySelectorAll('.filter-bar')).at(-1);
    expect(lastRow?.querySelector('goa-button')?.textContent).toBe('Filter');
  });
});
