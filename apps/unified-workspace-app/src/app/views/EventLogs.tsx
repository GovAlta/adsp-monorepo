import { useMemo, useState } from 'react';
import { GoabButton, GoabCallout, GoabDatePicker, GoabFormItem, GoabInput, GoabText } from '@abgov/react-components';
import { customRange, DEFAULT_PRESET, RANGE_PRESETS, selectRange } from '../auditLog/timeRange';
import type { RangePreset } from '../auditLog/timeRange';
import { useAppliedFilters } from '../auditLog/useAppliedFilters';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useLogTenants } from '../auditLog/useLogTenants';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { FilterDropdown } from '../components/FilterDropdown';
import type { FilterOption } from '../components/FilterDropdown';
import { LoadState } from '../components/LoadState';
import { MissingRoleState } from '../components/MissingRoleState';
import { PageHeader } from '../components/PageHeader';
import { adminEventSource, tenantTokenEventSource } from '../eventLog/sources';
import type { EventQuery, EventRow } from '../eventLog/types';
import { VALUE_READER_ROLE } from '../tenantRecords';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';

interface EventLogsProps {
  session: SessionResponse;
}

const ALL = '';
// Each tenant is asked for 25 events, so a page of 25 always comes from one request.
const PAGE_SIZE = 25;
const COLUMNS = ['Timestamp', 'Tenant', 'Service', 'Event', 'Correlation ID'];

interface EventFilters {
  tenantId: string;
  search: string;
  correlationId: string;
  preset: RangePreset;
  customFrom: string;
  customTo: string;
}

const INITIAL_FILTERS: EventFilters = {
  tenantId: ALL,
  search: '',
  correlationId: '',
  preset: DEFAULT_PRESET,
  customFrom: '',
  customTo: '',
};

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('en-CA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

// value-service matches exactly, and events are named service:event, so "form-service" reads one service and
// "form-service:form-submitted" one of its events.
function resolveSearch(text: string): { namespace?: string; name?: string } {
  const [namespace, ...rest] = text.split(':');
  return { namespace: namespace.trim() || undefined, name: rest.join(':').trim() || undefined };
}

export function EventLogs({ session }: EventLogsProps) {
  const readable = useLogTenants(session, useApi('/api/tenants?pageSize=1000'), VALUE_READER_ROLE);
  const { draft, applied, edit, apply, refresh } = useAppliedFilters(INITIAL_FILTERS);
  const [rangeError, setRangeError] = useState<string>();

  const selected = useMemo(
    () => (applied.tenantId === ALL ? readable.tenants : readable.tenants.filter((t) => t.id === applied.tenantId)),
    [readable.tenants, applied.tenantId],
  );
  const { range } = selectRange(applied.preset, applied.rangeEnd, applied.customFrom, applied.customTo);
  const from = range?.occurredFrom;
  const to = range?.occurredTo;
  const { namespace, name } = resolveSearch(applied.search);
  const correlationId = applied.correlationId.trim();
  const query = useMemo(
    (): EventQuery | null =>
      from && to
        ? { occurredFrom: from, occurredTo: to, namespace, name, correlationId: correlationId || undefined }
        : null,
    [from, to, namespace, name, correlationId],
  );

  const log = useAuditLog<EventRow, EventQuery>({
    tenants: selected,
    source: readable.admin ? adminEventSource : tenantTokenEventSource,
    query: readable.loading ? null : query,
    pageSize: PAGE_SIZE,
  });
  const tenantNames = new Map(readable.tenants.map((t) => [t.id, t.name]));
  const tenantOptions: FilterOption[] = [
    { value: ALL, label: readable.admin ? 'All tenants' : 'All my tenants' },
    ...readable.tenants.map((t) => ({ value: t.id, label: t.name })),
  ];
  const draftRangeError = selectRange(draft.preset, Date.now(), draft.customFrom, draft.customTo).error;

  const editRange = <K extends 'preset' | 'customFrom' | 'customTo'>(key: K, value: EventFilters[K]) => {
    edit(key, value);
    setRangeError(undefined);
  };
  const filter = () => {
    const custom = draft.preset === 'custom' ? customRange(draft.customFrom, draft.customTo) : null;
    setRangeError(custom && 'error' in custom ? custom.error : undefined);
    if (!(custom && 'error' in custom)) apply();
  };
  const filterOnEnter = (key: string) => key === 'Enter' && filter();
  const retry = () => {
    refresh();
    log.reload();
  };

  if (!readable.loading && !readable.error && !readable.admin && readable.tenants.length === 0) {
    return <MissingRoleState page="Event Logs" roleName="value-reader" />;
  }

  return (
    <div className="page">
      <PageHeader
        title="Event Logs"
        description={
          readable.admin ? 'Events from every tenant, newest first.' : 'Events from your tenants, newest first.'
        }
      />

      <LoadState loading={readable.loading} error={readable.error} onRetry={readable.reload}>
        <div className="filter-bar filter-bar--fields">
          <FilterDropdown
            name="events-tenant"
            label="Tenant"
            value={draft.tenantId}
            options={tenantOptions}
            onChange={(value) => edit('tenantId', value)}
          />
          <GoabFormItem label="Service or event">
            <GoabInput
              name="events-search"
              type="search"
              leadingIcon="search"
              ariaLabel="Service or event"
              placeholder="For example form-service:form-submitted"
              value={draft.search}
              width="22rem"
              onChange={(detail) => edit('search', detail.value)}
              onKeyPress={(detail) => filterOnEnter(detail.key)}
            />
          </GoabFormItem>
          <FilterDropdown
            name="events-range"
            label="Time range"
            value={draft.preset}
            options={RANGE_PRESETS}
            onChange={(value) => editRange('preset', (value || DEFAULT_PRESET) as RangePreset)}
          />
          {draft.preset === 'custom' && (
            <>
              <GoabFormItem label="From">
                <GoabDatePicker
                  name="events-from"
                  value={draft.customFrom}
                  onChange={(detail) => editRange('customFrom', detail.valueStr)}
                />
              </GoabFormItem>
              <GoabFormItem label="To" error={rangeError ?? draftRangeError}>
                <GoabDatePicker
                  name="events-to"
                  value={draft.customTo}
                  onChange={(detail) => editRange('customTo', detail.valueStr)}
                />
              </GoabFormItem>
            </>
          )}
        </div>
        <div className="filter-bar filter-bar--fields">
          <GoabFormItem label="Correlation ID">
            <GoabInput
              name="events-correlation"
              ariaLabel="Correlation ID"
              value={draft.correlationId}
              width="22rem"
              onChange={(detail) => edit('correlationId', detail.value)}
              onKeyPress={(detail) => filterOnEnter(detail.key)}
            />
          </GoabFormItem>
          <div className="filter-bar__action">
            <GoabButton type="primary" leadingIcon="filter" onClick={filter}>
              Filter
            </GoabButton>
          </div>
        </div>

        {log.failedTenantIds.length > 0 && (
          <GoabCallout type="important" heading="Some events couldn't be loaded">
            Some tenants couldn't be read, so the list may be incomplete.
            <div className="load-state__retry">
              <GoabButton type="tertiary" size="compact" leadingIcon="refresh" onClick={retry}>
                Try again
              </GoabButton>
            </div>
          </GoabCallout>
        )}

        <LoadState loading={log.loading}>
          {query && log.rows.length === 0 && <EmptyState icon="pulse" heading="No events in this period" />}
          {log.rows.length > 0 && (
            <>
              <GoabText tag="div" size="body-s" color="secondary" mt="none" mb="xs">
                {`Showing ${log.rows.length} event${log.rows.length === 1 ? '' : 's'}${
                  log.hasMore ? ' · More available' : ''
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
                  {log.rows.map((row) => (
                    <tr key={`${row.tenantId}:${row.id}`}>
                      <td>{formatTime(row.occurredAt)}</td>
                      <td>{tenantNames.get(row.tenantId) ?? row.tenantId}</td>
                      <td>{row.namespace}</td>
                      <td>{row.name}</td>
                      <td>{row.correlationId ?? '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              {log.hasMore ? (
                <GoabButton type="secondary" disabled={log.loadingMore} onClick={log.loadMore} mt="m">
                  Load {PAGE_SIZE} more
                </GoabButton>
              ) : (
                <GoabText tag="div" size="body-s" color="secondary" mt="m" mb="none">
                  No more events in this period
                </GoabText>
              )}
            </>
          )}
        </LoadState>
      </LoadState>
    </div>
  );
}
