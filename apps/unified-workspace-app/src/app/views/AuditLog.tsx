import { useEffect, useMemo, useState } from 'react';
import {
  GoabButton,
  GoabCallout,
  GoabDatePicker,
  GoabDropdown,
  GoabDropdownItem,
  GoabFormItem,
  GoabInput,
  GoabText,
} from '@abgov/react-components';
import { isPlatformAdmin } from '../access';
import { customRange, DEFAULT_PRESET, presetRange, RANGE_PRESETS } from '../auditLog/timeRange';
import type { RangePreset } from '../auditLog/timeRange';
import { CATEGORIES, SEVERITIES } from '../auditLog/types';
import type { AuditCatalog, AuditQuery, AuditTimeRange } from '../auditLog/types';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useAuditTenants } from '../auditLog/useAuditTenants';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { LevelBadge } from '../components/LevelBadge';
import { LoadState } from '../components/LoadState';
import { MissingRoleState } from '../components/MissingRoleState';
import { PageHeader } from '../components/PageHeader';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';

interface AuditLogProps {
  session: SessionResponse;
}

interface Option {
  value: string;
  label: string;
}

const ALL = '';
// Each tenant is asked for 25 events, so a page of 25 always comes from one request.
const PAGE_SIZE = 25;
const TYPING_DELAY_MS = 400;
const COLUMNS = ['Timestamp', 'Tenant', 'Actor', 'Service', 'Action', 'Severity'];

const anyOf = (label: string, values: readonly string[]): Option[] => [
  { value: ALL, label },
  ...values.map((value) => ({ value, label: value })),
];

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('en-CA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// A custom range's error shows only once both dates are entered.
function selectRange(
  preset: RangePreset,
  rangeEnd: number,
  from: string,
  to: string,
): { range?: AuditTimeRange; error?: string } {
  if (preset !== 'custom') return { range: presetRange(preset, new Date(rangeEnd)) };
  const custom = customRange(from, to);
  return 'range' in custom ? custom : { error: from && to ? custom.error : undefined };
}

interface FilterDropdownProps {
  name: string;
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}

function FilterDropdown({ name, label, value, options, onChange }: FilterDropdownProps) {
  return (
    <GoabFormItem label={label}>
      <GoabDropdown
        name={name}
        ariaLabel={label}
        value={value}
        width="12rem"
        onChange={(detail) => onChange(detail.value ?? ALL)}
      >
        {options.map((option) => (
          <GoabDropdownItem key={option.value} value={option.value} label={option.label} />
        ))}
      </GoabDropdown>
    </GoabFormItem>
  );
}

// audit-service matches exactly, so a typed name is looked up in its action catalog to know which filter it is.
function resolveSearch(catalog: AuditCatalog, text: string): { namespace?: string; action?: string; error?: string } {
  const term = text.trim().toLowerCase();
  if (!term) return {};
  if (catalog.length === 0) return { action: text.trim() };
  const service = catalog.find(({ namespace }) => namespace.toLowerCase() === term);
  if (service) return { namespace: service.namespace };
  const owners = catalog.filter(({ actions }) => actions.some((action) => action.toLowerCase() === term));
  if (owners.length === 0) return { error: `No service or action called \u201c${text.trim()}\u201d.` };
  const action = owners[0].actions.find((name) => name.toLowerCase() === term);
  return owners.length === 1 ? { namespace: owners[0].namespace, action } : { action };
}

export function AuditLog({ session }: AuditLogProps) {
  const admin = isPlatformAdmin(session);
  const audit = useAuditTenants(session, useApi('/api/tenants?pageSize=1000'));
  const [preset, setPreset] = useState<RangePreset>(DEFAULT_PRESET);
  // When a preset range ends; it moves to now whenever the log is reloaded, so a page left open doesn't go stale.
  const [rangeEnd, setRangeEnd] = useState(() => Date.now());
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [tenantId, setTenantId] = useState(ALL);
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [catalog, setCatalog] = useState<AuditCatalog>([]);
  const [severity, setSeverity] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const restartRange = () => setRangeEnd(Date.now());
  const andRestartRange = (set: (value: string) => void) => (value: string) => {
    set(value);
    restartRange();
  };

  // Each reload reads every tenant, so the search applies once typing pauses rather than on every key.
  useEffect(() => {
    if (searchDraft.trim() === search) return;
    const timer = setTimeout(() => {
      setSearch(searchDraft.trim());
      setRangeEnd(Date.now());
    }, TYPING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchDraft, search]);

  const selected = useMemo(
    () => (tenantId === ALL ? audit.tenants : audit.tenants.filter((t) => t.id === tenantId)),
    [audit.tenants, tenantId],
  );
  const { loading: tenantsLoading, catalog: readCatalog } = audit;
  useEffect(() => {
    if (tenantsLoading) return;
    let active = true;
    readCatalog(selected).then((services) => active && setCatalog(services));
    return () => {
      active = false;
    };
  }, [tenantsLoading, readCatalog, selected]);

  const { range, error: customError } = selectRange(preset, rangeEnd, customFrom, customTo);
  const from = range?.occurredFrom;
  const to = range?.occurredTo;
  const { namespace = '', action = '', error: searchError } = resolveSearch(catalog, search);
  const query = useMemo((): AuditQuery | null => {
    if (!from || !to) return null;
    const filters = { namespace, action, severity, category };
    return {
      occurredFrom: from,
      occurredTo: to,
      ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)),
    };
  }, [from, to, namespace, action, severity, category]);

  const log = useAuditLog({
    tenants: selected,
    source: audit.source,
    query: audit.loading ? null : query,
    pageSize: PAGE_SIZE,
  });
  const tenantNames = new Map(audit.tenants.map((t) => [t.id, t.name]));
  const failedNames = log.failedTenantIds.map((id) => tenantNames.get(id) ?? id);
  const tenantOptions: Option[] = [
    { value: ALL, label: admin ? 'All tenants' : 'All my tenants' },
    ...audit.tenants.map((t) => ({ value: t.id, label: t.name })),
  ];

  const choosePreset = (value: string) => {
    setPreset((value || DEFAULT_PRESET) as RangePreset);
    restartRange();
  };
  const retry = () => {
    restartRange();
    log.reload();
  };

  if (!audit.loading && !audit.error && !admin && audit.tenants.length === 0) {
    return <MissingRoleState page="Audit Log" roleName="audit-reader" />;
  }

  return (
    <div className="page">
      <PageHeader
        title="Audit Log"
        description={
          admin ? 'Audit events from every tenant, newest first.' : 'Audit events from your tenants, newest first.'
        }
      />

      <LoadState loading={audit.loading} error={audit.error} onRetry={audit.reload}>
        <div className="filter-bar">
          <FilterDropdown
            name="audit-tenant"
            label="Tenant"
            value={tenantId}
            options={tenantOptions}
            onChange={andRestartRange(setTenantId)}
          />
          <GoabFormItem label="Service or action" error={searchError}>
            <GoabInput
              name="audit-search"
              type="search"
              leadingIcon="search"
              placeholder="For example user.login"
              value={searchDraft}
              width="22rem"
              onChange={(detail) => setSearchDraft(detail.value)}
            />
          </GoabFormItem>
          <FilterDropdown
            name="audit-range"
            label="Time range"
            value={preset}
            options={RANGE_PRESETS}
            onChange={choosePreset}
          />
          {preset === 'custom' && (
            <>
              <GoabFormItem label="From">
                <GoabDatePicker
                  name="audit-from"
                  value={customFrom}
                  onChange={(detail) => setCustomFrom(detail.valueStr)}
                />
              </GoabFormItem>
              <GoabFormItem label="To" error={customError}>
                <GoabDatePicker name="audit-to" value={customTo} onChange={(detail) => setCustomTo(detail.valueStr)} />
              </GoabFormItem>
            </>
          )}
        </div>
        <div className="filter-bar">
          <FilterDropdown
            name="audit-severity"
            label="Severity"
            value={severity}
            options={anyOf('Any severity', SEVERITIES)}
            onChange={andRestartRange(setSeverity)}
          />
          <FilterDropdown
            name="audit-category"
            label="Category"
            value={category}
            options={anyOf('Any category', CATEGORIES)}
            onChange={andRestartRange(setCategory)}
          />
        </div>

        {failedNames.length > 0 && (
          <GoabCallout type="important" heading="Some audit events couldn't be loaded">
            Couldn't load audit events from {failedNames.join(', ')}.
            <div className="load-state__retry">
              <GoabButton type="tertiary" size="compact" leadingIcon="refresh" onClick={retry}>
                Try again
              </GoabButton>
            </div>
          </GoabCallout>
        )}

        <LoadState loading={log.loading}>
          {log.rows.length === 0 ? (
            <EmptyState icon="clipboard" heading="No audit events in this period" />
          ) : (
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
                      <td>{row.actor ?? '–'}</td>
                      <td>{row.namespace}</td>
                      <td>{row.action}</td>
                      <td>
                        <LevelBadge level={row.severity} />
                      </td>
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
