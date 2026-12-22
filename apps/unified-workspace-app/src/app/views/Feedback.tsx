import { useCallback, useEffect, useMemo, useState } from 'react';
import { GoabButton, GoabCallout, GoabDatePicker, GoabFormItem, GoabText, GoabTooltip } from '@abgov/react-components';
import { selectRange, YEAR_RANGE } from '../auditLog/timeRange';
import type { RangePreset } from '../auditLog/timeRange';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useLogTenants } from '../auditLog/useLogTenants';
import { ChooseRangeState } from '../components/ChooseRangeState';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { FeedbackExportPanel } from '../components/FeedbackExportPanel';
import { FilterDropdown } from '../components/FilterDropdown';
import type { FilterOption } from '../components/FilterDropdown';
import { LoadState } from '../components/LoadState';
import { MissingRoleState } from '../components/MissingRoleState';
import { PageHeader } from '../components/PageHeader';
import { adminFeedbackSource, readFeedbackSites, tenantTokenFeedbackSource } from '../feedback/sources';
import { bySite, siteTenant } from '../feedback/sitesSource';
import type { FeedbackQuery, FeedbackRow } from '../feedback/types';
import { formatDateTime } from '../format';
import { FEEDBACK_READER_ROLE } from '../tenantRecords';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';

interface FeedbackProps {
  session: SessionResponse;
}

const ALL = '';
// Each tenant is asked for 25 submissions, so a page of 25 always comes from one request.
const PAGE_SIZE = 25;
// Feedback is sparse, so a week is the shortest range that usually shows any.
const DEFAULT_RANGE: RangePreset = '7d';
const COLUMNS = ['Submitted', 'Tenant', 'Site', 'View', 'Rating', 'Comment', 'Technical issue'];

export function Feedback({ session }: FeedbackProps) {
  const readable = useLogTenants(session, useApi('/api/tenants?pageSize=1000'), FEEDBACK_READER_ROLE);
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_RANGE);
  // When a preset range ends; it moves to now whenever the list is reloaded, so a page left open doesn't go stale.
  const [rangeEnd, setRangeEnd] = useState(() => Date.now());
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [tenantId, setTenantId] = useState(ALL);
  const [sites, setSites] = useState<string[]>([]);
  const [site, setSite] = useState(ALL);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportAll, setExportAll] = useState(true);
  const [exportSites, setExportSites] = useState<string[]>([]);
  const restartRange = useCallback(() => setRangeEnd(Date.now()), []);

  useEffect(() => {
    setSites([]);
    if (tenantId === ALL) return;
    let active = true;
    readFeedbackSites(tenantId, readable.admin).then((found) => active && setSites(found));
    return () => {
      active = false;
    };
  }, [tenantId, readable.admin]);

  const exportTenant = readable.tenants.find((t) => t.id === tenantId);
  const previewSites = exportOpen && !exportAll && exportSites.length > 0 ? exportSites : null;
  const previewKey = previewSites?.join('\u0000');
  const baseSource = readable.admin ? adminFeedbackSource : tenantTokenFeedbackSource;
  const selected = useMemo(() => {
    if (tenantId === ALL) return readable.tenants;
    const tenant = readable.tenants.find((t) => t.id === tenantId);
    if (!tenant) return [];
    return previewKey === undefined ? [tenant] : previewKey.split('\u0000').map((s) => siteTenant(tenant, s));
  }, [readable.tenants, tenantId, previewKey]);
  const listSource = useMemo(
    () => (previewKey === undefined ? baseSource : bySite(baseSource)),
    [baseSource, previewKey],
  );
  const { range, error: customError } = selectRange(preset, rangeEnd, customFrom, customTo, YEAR_RANGE);
  const from = range?.occurredFrom;
  const to = range?.occurredTo;
  const siteFilter = exportOpen ? undefined : site || undefined;
  const query = useMemo(
    (): FeedbackQuery | null => (from && to ? { occurredFrom: from, occurredTo: to, site: siteFilter } : null),
    [from, to, siteFilter],
  );

  const feedback = useAuditLog<FeedbackRow, FeedbackQuery>({
    tenants: selected,
    source: listSource,
    query: readable.loading ? null : query,
    pageSize: PAGE_SIZE,
  });
  const tenantNames = new Map(readable.tenants.map((t) => [t.id, t.name]));
  const hasFeedback = feedback.rows.length > 0;
  const showExport = hasFeedback || feedback.loading || exportOpen;
  const exportMatches = feedback.loading ? 'loading' : hasFeedback ? 'found' : 'none';
  const exportRange = from && to ? { occurredFrom: from, occurredTo: to } : null;
  const tenantOptions: FilterOption[] = [
    { value: ALL, label: readable.admin ? 'All tenants' : 'All my tenants' },
    ...readable.tenants.map((t) => ({ value: t.id, label: t.name })),
  ];

  const resetExport = () => {
    setExportOpen(false);
    setExportAll(true);
    setExportSites([]);
  };
  const chooseExportAll = (checked: boolean) => {
    setExportAll(checked);
    if (checked) setExportSites([]);
  };
  const toggleExportSite = (value: string, checked: boolean) => {
    setExportAll(false);
    setExportSites((current) => (checked ? [...current, value] : current.filter((s) => s !== value)));
  };

  // A site belongs to one tenant, so it's cleared in the same render that changes the tenant.
  const chooseTenant = (value: string) => {
    setTenantId(value);
    setSite(ALL);
    resetExport();
    restartRange();
  };
  const chooseSite = (value: string) => {
    setSite(value);
    restartRange();
  };
  const choosePreset = (value: string) => {
    setPreset((value || DEFAULT_RANGE) as RangePreset);
    restartRange();
  };
  const retry = () => {
    restartRange();
    feedback.reload();
  };
  const toggleExport = () => {
    if (!exportTenant) return;
    if (exportOpen) resetExport();
    else setExportOpen(true);
  };
  const exportButton = (
    <GoabButton type="secondary" size="compact" leadingIcon="download" disabled={!exportTenant} onClick={toggleExport}>
      {exportOpen ? 'Close export' : 'Export feedback'}
    </GoabButton>
  );

  if (!readable.loading && !readable.error && !readable.admin && readable.tenants.length === 0) {
    return <MissingRoleState page="Feedback" roleName="feedback-reader" />;
  }

  return (
    <div className="page">
      <PageHeader
        title="Feedback"
        description={
          readable.admin ? 'Feedback from every tenant, newest first.' : 'Feedback from your tenants, newest first.'
        }
      />

      <LoadState loading={readable.loading} error={readable.error} onRetry={readable.reload}>
        <div className="filter-bar filter-bar--fields">
          <FilterDropdown
            name="feedback-tenant"
            label="Tenant"
            value={tenantId}
            options={tenantOptions}
            onChange={chooseTenant}
          />
          {tenantId !== ALL && !exportOpen && (
            <FilterDropdown
              name="feedback-site"
              label="Site"
              value={site}
              options={[{ value: ALL, label: 'All sites' }, ...sites.map((s) => ({ value: s, label: s }))]}
              onChange={chooseSite}
            />
          )}
          <FilterDropdown
            name="feedback-range"
            label="Time range"
            value={preset}
            options={YEAR_RANGE.presets}
            onChange={choosePreset}
          />
          {preset === 'custom' && (
            <>
              <GoabFormItem label="From">
                <GoabDatePicker
                  name="feedback-from"
                  value={customFrom}
                  onChange={(detail) => setCustomFrom(detail.valueStr)}
                />
              </GoabFormItem>
              <GoabFormItem label="To" error={customError}>
                <GoabDatePicker
                  name="feedback-to"
                  value={customTo}
                  onChange={(detail) => setCustomTo(detail.valueStr)}
                />
              </GoabFormItem>
            </>
          )}
          {showExport && (
            <div className="filter-bar__action filter-bar__action--end">
              {exportTenant ? (
                exportButton
              ) : (
                <GoabTooltip content="Select a tenant to export its feedback">{exportButton}</GoabTooltip>
              )}
            </div>
          )}
        </div>

        {exportTenant && showExport && exportOpen && (
          <FeedbackExportPanel
            key={exportTenant.id}
            tenant={exportTenant}
            sites={sites}
            allSites={exportAll}
            selected={exportSites}
            matches={exportMatches}
            range={exportRange}
            source={baseSource}
            onAllSites={chooseExportAll}
            onToggleSite={toggleExportSite}
          />
        )}

        {feedback.failedTenantIds.length > 0 && (
          <GoabCallout type="important" heading="Some feedback couldn't be loaded">
            Some tenants couldn't be read, so the list may be incomplete.
            <div className="load-state__retry">
              <GoabButton type="tertiary" size="compact" leadingIcon="refresh" onClick={retry}>
                Try again
              </GoabButton>
            </div>
          </GoabCallout>
        )}

        <LoadState loading={feedback.loading}>
          {!query && <ChooseRangeState maxLabel={YEAR_RANGE.maxLabel} />}
          {query && feedback.rows.length === 0 && (
            <EmptyState icon="chatbubbles" heading="No feedback in this period" />
          )}
          {feedback.rows.length > 0 && (
            <>
              <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="xs">
                {`Showing ${feedback.rows.length} submission${feedback.rows.length === 1 ? '' : 's'}${
                  feedback.hasMore ? ' · More available' : ''
                }`}
              </GoabText>
              <DataTable>
                <thead>
                  <tr>
                    {COLUMNS.map((column) => (
                      <th key={column}>{column}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {feedback.rows.map((row) => (
                    <tr key={`${row.tenantId}:${row.id}`}>
                      <td>{formatDateTime(row.occurredAt)}</td>
                      <td>{tenantNames.get(row.tenantId) ?? row.tenantId}</td>
                      <td>{row.site}</td>
                      <td>{row.view}</td>
                      <td>
                        <div>{`${row.ratingValue}/5`}</div>
                        <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="none">
                          {row.rating}
                        </GoabText>
                      </td>
                      <td>{row.comment || '–'}</td>
                      <td>{row.technicalIssue || '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              {feedback.hasMore ? (
                <GoabButton type="secondary" disabled={feedback.loadingMore} onClick={feedback.loadMore} mt="m">
                  Load {PAGE_SIZE} more
                </GoabButton>
              ) : (
                <GoabText tag="div" size="body-s" color="secondary" mt="m" mb="none">
                  No more feedback in this period
                </GoabText>
              )}
            </>
          )}
        </LoadState>
      </LoadState>
    </div>
  );
}
