import { useCallback, useEffect, useMemo, useState } from 'react';
import { GoabButton, GoabCallout, GoabDatePicker, GoabFormItem, GoabInput, GoabText } from '@abgov/react-components';
import { DEFAULT_PRESET, RANGE_PRESETS, selectRange } from '../auditLog/timeRange';
import type { RangePreset } from '../auditLog/timeRange';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useLogTenants } from '../auditLog/useLogTenants';
import { DataTable } from '../components/DataTable';
import { ChooseRangeState } from '../components/ChooseRangeState';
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
const TYPING_DELAY_MS = 400;
const MAX_NAMED_FAILURES = 5;
const COLUMNS = ['Timestamp', 'Tenant', 'Service', 'Event', 'Correlation ID'];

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

function nameList(names: string[]): string {
  const named = names.slice(0, MAX_NAMED_FAILURES).join(', ');
  return names.length > MAX_NAMED_FAILURES ? `${named} and ${names.length - MAX_NAMED_FAILURES} more` : named;
}

// value-service matches exactly, and events are named service:event, so "form-service" reads one service and
// "form-service:form-submitted" one of its events.
function resolveSearch(text: string): { namespace?: string; name?: string } {
  const [namespace, ...rest] = text.split(':');
  return { namespace: namespace.trim() || undefined, name: rest.join(':').trim() || undefined };
}

// The filter applies once typing pauses, since each change reads every tenant again.
function useSettled(draft: string, onSettle: () => void): string {
  const [settled, setSettled] = useState('');
  useEffect(() => {
    if (draft.trim() === settled) return;
    const timer = setTimeout(() => {
      setSettled(draft.trim());
      onSettle();
    }, TYPING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, settled, onSettle]);
  return settled;
}

export function EventLogs({ session }: EventLogsProps) {
  const readable = useLogTenants(session, useApi('/api/tenants?pageSize=1000'), VALUE_READER_ROLE);
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_PRESET);
  // When a preset range ends; it moves to now whenever the log is reloaded, so a page left open doesn't go stale.
  const [rangeEnd, setRangeEnd] = useState(() => Date.now());
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [tenantId, setTenantId] = useState(ALL);
  const [searchDraft, setSearchDraft] = useState('');
  const [correlationDraft, setCorrelationDraft] = useState('');
  const restartRange = useCallback(() => setRangeEnd(Date.now()), []);
  const search = useSettled(searchDraft, restartRange);
  const correlationId = useSettled(correlationDraft, restartRange);

  const selected = useMemo(
    () => (tenantId === ALL ? readable.tenants : readable.tenants.filter((t) => t.id === tenantId)),
    [readable.tenants, tenantId],
  );
  const { range, error: customError } = selectRange(preset, rangeEnd, customFrom, customTo);
  const from = range?.occurredFrom;
  const to = range?.occurredTo;
  const { namespace, name } = resolveSearch(search);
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
  const failedNames = log.failedTenantIds.map((id) => tenantNames.get(id) ?? id);
  const tenantOptions: FilterOption[] = [
    { value: ALL, label: readable.admin ? 'All tenants' : 'All my tenants' },
    ...readable.tenants.map((t) => ({ value: t.id, label: t.name })),
  ];

  const chooseTenant = (value: string) => {
    setTenantId(value);
    restartRange();
  };
  const choosePreset = (value: string) => {
    setPreset((value || DEFAULT_PRESET) as RangePreset);
    restartRange();
  };
  const retry = () => {
    restartRange();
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
        <div className="filter-bar">
          <FilterDropdown
            name="events-tenant"
            label="Tenant"
            value={tenantId}
            options={tenantOptions}
            onChange={chooseTenant}
          />
          <GoabFormItem label="Service or event">
            <GoabInput
              name="events-search"
              type="search"
              leadingIcon="search"
              ariaLabel="Service or event"
              placeholder="For example form-service:form-submitted"
              value={searchDraft}
              width="22rem"
              onChange={(detail) => setSearchDraft(detail.value)}
            />
          </GoabFormItem>
          <FilterDropdown
            name="events-range"
            label="Time range"
            value={preset}
            options={RANGE_PRESETS}
            onChange={choosePreset}
          />
          {preset === 'custom' && (
            <>
              <GoabFormItem label="From">
                <GoabDatePicker
                  name="events-from"
                  value={customFrom}
                  onChange={(detail) => setCustomFrom(detail.valueStr)}
                />
              </GoabFormItem>
              <GoabFormItem label="To" error={customError}>
                <GoabDatePicker name="events-to" value={customTo} onChange={(detail) => setCustomTo(detail.valueStr)} />
              </GoabFormItem>
            </>
          )}
        </div>
        <div className="filter-bar">
          <GoabFormItem label="Correlation ID">
            <GoabInput
              name="events-correlation"
              ariaLabel="Correlation ID"
              value={correlationDraft}
              width="22rem"
              onChange={(detail) => setCorrelationDraft(detail.value)}
            />
          </GoabFormItem>
        </div>

        {failedNames.length > 0 && (
          <GoabCallout type="important" heading="Some events couldn't be loaded">
            Couldn't load events from {nameList(failedNames)}.
            <div className="load-state__retry">
              <GoabButton type="tertiary" size="compact" leadingIcon="refresh" onClick={retry}>
                Try again
              </GoabButton>
            </div>
          </GoabCallout>
        )}

        <LoadState loading={log.loading}>
          {!query && <ChooseRangeState />}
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
