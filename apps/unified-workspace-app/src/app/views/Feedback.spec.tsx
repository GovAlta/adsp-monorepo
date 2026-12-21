import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useLogTenants } from '../auditLog/useLogTenants';
import { adminFeedbackSource, readFeedbackSites, tenantTokenFeedbackSource } from '../feedback/sources';
import type { FeedbackQuery, FeedbackRow } from '../feedback/types';
import { FEEDBACK_READER_ROLE } from '../tenantRecords';
import type { SessionResponse } from '../types';
import { Feedback } from './Feedback';

jest.mock('../auditLog/useAuditLog');
jest.mock('../auditLog/useLogTenants');
jest.mock('../feedback/sources');
jest.mock('../useApi');

const HOUR = 3_600_000;
const session = { platformRole: 'operator' } as SessionResponse;
const tenants = [
  { id: 'urn:t1', name: 'Alpha' },
  { id: 'urn:t2', name: 'Beta' },
];
const row: FeedbackRow = {
  id: ':0',
  tenantId: 'urn:t1',
  occurredAt: '2026-12-15T10:00:00.000Z',
  site: 'https://a.example',
  view: '/apply',
  rating: 'good',
  ratingValue: 4,
  comment: 'Clear form',
  technicalIssue: 'Upload button froze',
};
const log = {
  rows: [row] as FeedbackRow[],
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
  return render(<Feedback session={session} />);
}
const lastOptions = () => jest.mocked(useAuditLog).mock.calls.at(-1)![0];
const lastQuery = () => lastOptions().query as FeedbackQuery | null;
const spanOf = (query: FeedbackQuery | null) =>
  query ? Date.parse(query.occurredTo) - Date.parse(query.occurredFrom) : NaN;
const change = (container: HTMLElement, name: string, detail: Record<string, unknown>) =>
  act(() => {
    fireEvent(
      container.querySelector(`[name="${name}"]`) as Element,
      new CustomEvent('_change', { detail: { name, ...detail } }),
    );
  });

describe('Feedback', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(readFeedbackSites).mockResolvedValue(['https://a.example', 'https://b.example']);
  });

  it('reads every tenant with the feedback reader role for the last 7 days, 25 at a time', () => {
    renderPage();

    const { tenants: selected, pageSize, source } = lastOptions();
    expect(jest.mocked(useLogTenants).mock.calls[0][2]).toBe(FEEDBACK_READER_ROLE);
    expect(selected).toEqual(tenants);
    expect(pageSize).toBe(25);
    expect(source).toBe(tenantTokenFeedbackSource);
    expect(spanOf(lastQuery())).toBe(7 * 24 * HOUR);
  });

  it('reads through the workspace service for a platform admin', () => {
    const { container } = renderPage({ admin: true });

    expect(lastOptions().source).toBe(adminFeedbackSource);
    expect(container.querySelector('goa-dropdown-item[value=""]')?.getAttribute('label')).toBe('All tenants');
  });

  it('shows the time, tenant, site, view, rating, comment and technical issue of each submission', () => {
    const { container } = renderPage({
      logState: { rows: [row, { ...row, id: ':1', comment: '', technicalIssue: '' }] },
    });

    expect(Array.from(container.querySelectorAll('thead th'), (th) => th.textContent)).toEqual([
      'Submitted',
      'Tenant',
      'Site',
      'View',
      'Rating',
      'Comment',
      'Technical issue',
    ]);
    // A cell with several lines reads as its lines joined with " | ".
    const lines = (td: Element) =>
      td.children.length > 1 ? Array.from(td.children, (line) => line.textContent).join(' | ') : td.textContent;
    const cells = Array.from(container.querySelectorAll('tbody tr'), (tr) =>
      Array.from(tr.querySelectorAll('td'), lines).slice(1),
    );
    expect(cells).toEqual([
      ['Alpha', 'https://a.example', '/apply', '4/5 | good', 'Clear form', 'Upload button froze'],
      ['Alpha', 'https://a.example', '/apply', '4/5 | good', '–', '–'],
    ]);
  });

  it('says how many submissions are shown and that more are available, and loads 25 more', () => {
    renderPage();

    expect(screen.getByText('Showing 1 submission · More available')).toBeTruthy();
    fireEvent(screen.getByText('Load 25 more'), new CustomEvent('_click'));
    expect(log.loadMore).toHaveBeenCalled();
  });

  it('says when there is no more feedback', () => {
    renderPage({ logState: { hasMore: false } });

    expect(screen.queryByText('Load 25 more')).toBeNull();
    expect(screen.getByText('No more feedback in this period')).toBeTruthy();
  });

  it('shows the empty state when nothing was submitted in the period', () => {
    renderPage({ logState: { rows: [], hasMore: false } });

    expect(screen.getByText('No feedback in this period')).toBeTruthy();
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

    expect(screen.getByText("You don't have access to Feedback")).toBeTruthy();
    expect(screen.getByText(/feedback-reader/)).toBeTruthy();
  });

  it("narrows to one tenant and offers that tenant's sites", async () => {
    const { container } = renderPage();
    expect(container.querySelector('[name="feedback-site"]')).toBeNull();

    change(container, 'feedback-tenant', { value: 'urn:t2' });

    expect(lastOptions().tenants).toEqual([{ id: 'urn:t2', name: 'Beta' }]);
    expect(readFeedbackSites).toHaveBeenCalledWith('urn:t2', false);
    await waitFor(() => expect(container.querySelector('goa-dropdown-item[value="https://b.example"]')).toBeTruthy());
  });

  it('disables the export until a single tenant is chosen, and does not open it meanwhile', () => {
    const { container } = renderPage();
    const exportButton = () => screen.getByText('Export feedback').closest('goa-button') as Element;

    expect(exportButton().getAttribute('disabled')).toBe('true');
    act(() => void fireEvent(exportButton(), new CustomEvent('_click')));
    expect(container.querySelector('[name="feedback-export-all-sites"]')).toBeNull();

    change(container, 'feedback-tenant', { value: 'urn:t1' });

    expect(exportButton().getAttribute('disabled')).not.toBe('true');
  });

  it('opens and closes the export panel from the button beside the filters', () => {
    const { container } = renderPage();
    change(container, 'feedback-tenant', { value: 'urn:t1' });
    expect(container.querySelector('[name="feedback-export-all-sites"]')).toBeNull();

    act(() => void fireEvent(screen.getByText('Export feedback'), new CustomEvent('_click')));

    expect(container.querySelector('[name="feedback-export-all-sites"]')).toBeTruthy();
    expect(screen.getByText('Close export')).toBeTruthy();

    act(() => void fireEvent(screen.getByText('Close export'), new CustomEvent('_click')));

    expect(container.querySelector('[name="feedback-export-all-sites"]')).toBeNull();
  });

  it('offers no export when there is no feedback', () => {
    const { container } = renderPage({ logState: { rows: [] } });
    change(container, 'feedback-tenant', { value: 'urn:t1' });

    expect(screen.queryByText('Export feedback')).toBeNull();
  });

  it('keeps the export offered while feedback is loading', () => {
    const { container } = renderPage({ logState: { rows: [], loading: true } });
    change(container, 'feedback-tenant', { value: 'urn:t1' });

    expect(screen.getByText('Export feedback')).toBeTruthy();
  });

  const tickSite = (container: HTMLElement, site: string, checked: boolean) =>
    act(() => {
      const name = `feedback-export-site-${site}`;
      fireEvent(
        container.querySelector(`goa-checkbox[name="${name}"]`) as Element,
        new CustomEvent('_change', { detail: { name, checked } }),
      );
    });
  const openExport = () => act(() => void fireEvent(screen.getByText('Export feedback'), new CustomEvent('_click')));
  const isSiteRead = (tenantList: Array<{ id: string }>) => tenantList.some((t) => t.id.includes('\u0000'));

  it('lists only the sites ticked for export while the export is open, and restores the list when it closes', async () => {
    const { container } = renderPage();
    change(container, 'feedback-tenant', { value: 'urn:t1' });
    await waitFor(() => expect(container.querySelector('[name="feedback-site"]')).toBeTruthy());
    change(container, 'feedback-site', { value: 'https://b.example' });

    openExport();

    expect(container.querySelector('[name="feedback-site"]')).toBeNull();
    expect(lastQuery()?.site).toBeUndefined();
    expect(lastOptions().tenants).toEqual([{ id: 'urn:t1', name: 'Alpha' }]);

    tickSite(container, 'https://a.example', true);

    expect(lastOptions().tenants.map((t) => t.id)).toEqual(['urn:t1\u0000https://a.example']);
    expect(lastOptions().source).not.toBe(tenantTokenFeedbackSource);

    act(() => void fireEvent(screen.getByText('Close export'), new CustomEvent('_click')));

    expect(lastOptions().tenants).toEqual([{ id: 'urn:t1', name: 'Alpha' }]);
    expect(lastOptions().source).toBe(tenantTokenFeedbackSource);
    expect(lastQuery()?.site).toBe('https://b.example');
  });

  it('says the ticked sites have no feedback, and keeps the export open to change them', async () => {
    const { container } = renderPage();
    jest
      .mocked(useAuditLog)
      .mockImplementation((options) => ({ ...log, rows: isSiteRead(options.tenants) ? [] : [row] }) as never);
    change(container, 'feedback-tenant', { value: 'urn:t1' });
    openExport();
    expect(container.querySelector('goa-callout[heading="No matching feedback found"]')).toBeNull();
    await waitFor(() =>
      expect(container.querySelector('goa-checkbox[name="feedback-export-site-https://b.example"]')).toBeTruthy(),
    );

    tickSite(container, 'https://b.example', true);

    expect(container.querySelector('goa-callout[heading="No matching feedback found"]')).toBeTruthy();
    expect(screen.getByText('Close export')).toBeTruthy();

    tickSite(container, 'https://b.example', false);
    tickSite(container, 'https://a.example', true);
    tickSite(container, 'https://a.example', false);

    expect(container.querySelector('goa-callout[heading="No matching feedback found"]')).toBeNull();
  });
  it('filters by site, and clears the site when the tenant changes', async () => {
    const { container } = renderPage();
    change(container, 'feedback-tenant', { value: 'urn:t1' });
    await waitFor(() => expect(container.querySelector('[name="feedback-site"]')).toBeTruthy());

    change(container, 'feedback-site', { value: 'https://a.example' });
    expect(lastQuery()?.site).toBe('https://a.example');

    change(container, 'feedback-tenant', { value: 'urn:t2' });
    expect(lastQuery()?.site).toBeUndefined();
  });

  it("never asks another tenant for the previous tenant's site", async () => {
    const { container } = renderPage();
    change(container, 'feedback-tenant', { value: 'urn:t1' });
    await waitFor(() => expect(container.querySelector('[name="feedback-site"]')).toBeTruthy());
    change(container, 'feedback-site', { value: 'https://a.example' });
    jest.mocked(useAuditLog).mockClear();

    change(container, 'feedback-tenant', { value: 'urn:t2' });

    const askedBetaForAlphaSite = jest
      .mocked(useAuditLog)
      .mock.calls.some(([options]) => options.tenants[0]?.id === 'urn:t2' && (options.query as FeedbackQuery)?.site);
    expect(askedBetaForAlphaSite).toBe(false);
  });

  it('switches to the last 24 hours', () => {
    const { container } = renderPage();

    change(container, 'feedback-range', { value: '24h' });

    expect(spanOf(lastQuery())).toBe(24 * HOUR);
  });

  it('offers and reads the last 12 months', () => {
    const { container } = renderPage();
    expect(container.querySelector('goa-dropdown-item[value="12m"]')?.getAttribute('label')).toBe('Last 12 months');

    change(container, 'feedback-range', { value: '12m' });

    expect(spanOf(lastQuery())).toBe(365 * 24 * HOUR);
  });

  it('reads a custom range longer than 31 days', () => {
    const { container } = renderPage();

    change(container, 'feedback-range', { value: 'custom' });
    change(container, 'feedback-from', { valueStr: '2026-01-01' });
    change(container, 'feedback-to', { valueStr: '2026-12-17' });

    expect(lastQuery()).toEqual(
      expect.objectContaining({ occurredFrom: new Date('2026-01-01T00:00:00').toISOString() }),
    );
  });

  it('refuses a custom range over 12 months and loads nothing for it', () => {
    const { container } = renderPage();

    change(container, 'feedback-range', { value: 'custom' });
    change(container, 'feedback-from', { valueStr: '2025-12-01' });
    change(container, 'feedback-to', { valueStr: '2026-12-15' });

    expect(lastQuery()).toBeNull();
    expect(container.querySelector('goa-form-item[error]')?.getAttribute('error')).toBe(
      'Choose a range of 12 months or less.',
    );
  });

  it('asks for dates instead of saying nothing was submitted while a custom range is incomplete', () => {
    const { container } = renderPage({ logState: { rows: [], hasMore: false } });

    change(container, 'feedback-range', { value: 'custom' });
    change(container, 'feedback-from', { valueStr: '2026-12-01' });

    expect(screen.getByText('Choose a start and an end date')).toBeTruthy();
    expect(screen.getByText('The range can be up to 12 months.')).toBeTruthy();
    expect(screen.queryByText('No feedback in this period')).toBeNull();
  });

  it('labels every filter for screen readers', async () => {
    const { container } = renderPage();
    change(container, 'feedback-tenant', { value: 'urn:t1' });
    await waitFor(() => expect(container.querySelector('[name="feedback-site"]')).toBeTruthy());

    const labels = Array.from(container.querySelectorAll('.filter-bar goa-dropdown'), (el) =>
      el.getAttribute('arialabel'),
    );
    expect(labels).toEqual(['Tenant', 'Site', 'Time range']);
  });
});
