import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { downloadCsv, recordFeedbackExport } from '../feedback/exportFeedback';
import type { FeedbackRow, FeedbackSource } from '../feedback/types';
import { FeedbackExportPanel } from './FeedbackExportPanel';

jest.mock('../feedback/exportFeedback', () => ({
  ...jest.requireActual('../feedback/exportFeedback'),
  downloadCsv: jest.fn(),
  recordFeedbackExport: jest.fn(),
}));

const tenant = { id: 'urn:t1', name: 'Alpha' };
const range = { occurredFrom: '2026-12-09T00:00:00.000Z', occurredTo: '2026-12-16T00:00:00.000Z' };
const row: FeedbackRow = {
  id: ':0',
  tenantId: tenant.id,
  occurredAt: '2026-12-15T10:00:00.000Z',
  site: 'https://a.example',
  view: '/apply',
  rating: 'good',
  ratingValue: 4,
  comment: 'Clear form',
  technicalIssue: '',
};
const sourceOf = (rows: FeedbackRow[]): FeedbackSource =>
  jest.fn().mockResolvedValue([{ tenantId: tenant.id, status: 'ok', rows }]);

beforeAll(() => {
  const { webcrypto } = jest.requireActual('crypto');
  const { TextEncoder: NodeTextEncoder } = jest.requireActual('util');
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  Object.defineProperty(globalThis, 'TextEncoder', { value: NodeTextEncoder, configurable: true });
});

const click = (text: string) => act(() => void fireEvent(screen.getByText(text), new CustomEvent('_click')));
const tick = (container: HTMLElement, name: string, checked: boolean) =>
  act(() => {
    fireEvent(
      container.querySelector(`goa-checkbox[name="${name}"]`) as Element,
      new CustomEvent('_change', { detail: { name, checked } }),
    );
  });

interface HarnessProps {
  source: FeedbackSource;
  panelRange: typeof range | null;
  matches: 'loading' | 'found' | 'none';
}

function Harness({ source, panelRange, matches }: HarnessProps) {
  const [allSites, setAllSites] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <FeedbackExportPanel
      tenant={tenant}
      sites={['https://a.example', 'https://b.example']}
      allSites={allSites}
      selected={selected}
      matches={matches}
      range={panelRange}
      source={source}
      onAllSites={(checked) => {
        setAllSites(checked);
        if (checked) setSelected([]);
      }}
      onToggleSite={(site, checked) => {
        setAllSites(false);
        setSelected((current) => (checked ? [...current, site] : current.filter((value) => value !== site)));
      }}
    />
  );
}

function renderPanel(
  source: FeedbackSource,
  { panelRange = range, matches = 'found' }: Partial<Pick<HarnessProps, 'panelRange' | 'matches'>> = {},
) {
  return render(<Harness source={source} panelRange={panelRange} matches={matches} />);
}

describe('FeedbackExportPanel', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers every site of the tenant and an all sites choice', () => {
    const { container } = renderPanel(sourceOf([]));

    expect(container.querySelector('goa-checkbox[name="feedback-export-all-sites"]')).toBeTruthy();
    expect(container.querySelector('goa-checkbox[name="feedback-export-site-https://b.example"]')).toBeTruthy();
  });

  it('downloads the tenant feedback as a file and records the export', async () => {
    const source = sourceOf([row]);
    renderPanel(source);

    click('Download CSV');

    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    expect(jest.mocked(downloadCsv).mock.calls[0][0]).toBe('feedback-alpha-2026-12-09-to-2026-12-16.csv');
    expect(jest.mocked(downloadCsv).mock.calls[0][1]).toContain('Clear form');
    expect(recordFeedbackExport).toHaveBeenCalledWith({
      tenantId: tenant.id,
      range,
      sites: [],
      status: 'success',
      recordCount: 1,
    });
    expect(await screen.findByText('The file holds 1 submission.')).toBeTruthy();
  });

  it('says so and creates no file when the read finds nothing', async () => {
    const { container } = renderPanel(sourceOf([]));

    click('Download CSV');

    await waitFor(() =>
      expect(container.querySelector('goa-callout[heading="No matching feedback found"]')).toBeTruthy(),
    );
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it('says the export failed, and records the failure, when feedback cannot be read', async () => {
    const { container } = renderPanel(jest.fn().mockResolvedValue([{ tenantId: tenant.id, status: 'error' }]));

    click('Download CSV');

    await waitFor(() => expect(container.querySelector('goa-callout[heading="The export failed"]')).toBeTruthy());
    expect(downloadCsv).not.toHaveBeenCalled();
    expect(recordFeedbackExport).toHaveBeenCalledWith({ tenantId: tenant.id, range, sites: [], status: 'failure' });
  });

  it('cannot export without a valid time range', () => {
    const { container } = renderPanel(sourceOf([row]), { panelRange: null });

    expect(screen.getByText('Choose a valid time range to export.')).toBeTruthy();
    expect(container.querySelector('goa-button[disabled="true"]')).toBeTruthy();
  });

  it('cannot export once all sites is unticked and no site is chosen', () => {
    const source = sourceOf([row]);
    const { container } = renderPanel(source);

    tick(container, 'feedback-export-all-sites', false);

    expect(screen.getByText('Choose at least one site, or all sites.')).toBeTruthy();
    expect(container.querySelector('goa-button[disabled="true"]')).toBeTruthy();
    click('Download CSV');
    expect(source).not.toHaveBeenCalled();
  });

  it('exports only the chosen sites, and all sites again once that is ticked', async () => {
    const source = sourceOf([row]);
    const { container } = renderPanel(source);

    tick(container, 'feedback-export-site-https://b.example', true);
    click('Download CSV');

    await waitFor(() => expect(source).toHaveBeenCalledTimes(1));
    expect(jest.mocked(source).mock.calls[0][1]).toMatchObject({ site: 'https://b.example' });
    await screen.findByText('The file holds 1 submission.');
    expect(recordFeedbackExport).toHaveBeenCalledWith(expect.objectContaining({ sites: ['https://b.example'] }));

    tick(container, 'feedback-export-all-sites', true);
    click('Download CSV');

    await waitFor(() => expect(source).toHaveBeenCalledTimes(2));
    expect(jest.mocked(source).mock.calls[1][1].site).toBeUndefined();
  });

  it('says there is no matching feedback before any download, and disables the download', () => {
    const source = sourceOf([row]);
    const { container } = renderPanel(source, { matches: 'none' });

    expect(container.querySelector('goa-callout[heading="No matching feedback found"]')).toBeTruthy();
    expect(container.querySelector('goa-button[disabled="true"]')).toBeTruthy();
    click('Download CSV');
    expect(source).not.toHaveBeenCalled();
  });

  it('shows no such message while the matches are loading or found', () => {
    const loading = renderPanel(sourceOf([row]), { matches: 'loading' });
    expect(loading.container.querySelector('goa-callout[heading="No matching feedback found"]')).toBeNull();
    loading.unmount();

    const found = renderPanel(sourceOf([row]), { matches: 'found' });
    expect(found.container.querySelector('goa-callout[heading="No matching feedback found"]')).toBeNull();
  });

  it("clears the last export's result when the sites change", async () => {
    const { container } = renderPanel(sourceOf([row]));
    click('Download CSV');
    await screen.findByText('The file holds 1 submission.');

    tick(container, 'feedback-export-site-https://a.example', true);

    expect(screen.queryByText('The file holds 1 submission.')).toBeNull();
  });
});
