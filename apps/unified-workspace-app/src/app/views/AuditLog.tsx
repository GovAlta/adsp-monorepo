import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  GoabButton,
  GoabCallout,
  GoabCheckbox,
  GoabDatePicker,
  GoabFormItem,
  GoabInput,
  GoabText,
} from '@abgov/react-components';
import { isPlatformAdmin } from '../access';
import { customRange, DEFAULT_PRESET, RANGE_PRESETS, selectRange } from '../auditLog/timeRange';
import type { RangePreset } from '../auditLog/timeRange';
import { CATEGORIES, SEVERITIES, WORKSPACE_READ_ACTIONS } from '../auditLog/types';
import type { AuditCatalog, AuditQuery } from '../auditLog/types';
import { useAppliedFilters } from '../auditLog/useAppliedFilters';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useAuditTenants } from '../auditLog/useAuditTenants';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { FilterDropdown } from '../components/FilterDropdown';
import type { FilterOption } from '../components/FilterDropdown';
import { LevelBadge } from '../components/LevelBadge';
import { LoadState } from '../components/LoadState';
import { MissingRoleState } from '../components/MissingRoleState';
import { PageHeader } from '../components/PageHeader';
import { formatDateTime } from '../format';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';

interface AuditLogProps {
  session: SessionResponse;
}

const ALL = '';
// Each tenant is asked for 25 events, so a page of 25 always comes from one request.
const PAGE_SIZE = 25;
const COLUMNS = ['Timestamp', 'Tenant', 'Actor', 'Service', 'Action', 'Severity'];

interface AuditFilters {
  tenantId: string;
  search: string;
  namespace: string;
  action: string;
  preset: RangePreset;
  customFrom: string;
  customTo: string;
  severity: string;
  category: string;
  showReads: boolean;
}

const INITIAL_FILTERS: AuditFilters = {
  tenantId: ALL,
  search: '',
  namespace: '',
  action: '',
  preset: DEFAULT_PRESET,
  customFrom: '',
  customTo: '',
  severity: ALL,
  category: ALL,
  showReads: false,
};

const anyOf = (label: string, values: readonly string[]): FilterOption[] => [
  { value: ALL, label },
  ...values.map((value) => ({ value, label: value })),
];

// audit-service matches exactly, so a typed name is looked up in its action catalog to know which filter it is.
function resolveSearch(catalog: AuditCatalog, text: string): { namespace?: string; action?: string; error?: string } {
  const term = text.trim().toLowerCase();
  if (!term) return {};
  if (catalog.length === 0) return { action: text.trim() };
  const service = catalog.find(({ namespace }) => namespace.toLowerCase() === term);
  if (service) return { namespace: service.namespace };
  const owners = catalog.filter(({ actions }) => actions.some((action) => action.toLowerCase() === term));
  if (owners.length === 0) return { error: `No service or action called “${text.trim()}”.` };
  const action = owners[0].actions.find((name) => name.toLowerCase() === term);
  return owners.length === 1 ? { namespace: owners[0].namespace, action } : { action };
}

export function AuditLog({ session }: AuditLogProps) {
  const admin = isPlatformAdmin(session);
  const audit = useAuditTenants(session, useApi('/api/tenants?pageSize=1000'));
  const { draft, applied, edit, apply, refresh } = useAppliedFilters(INITIAL_FILTERS);
  const [catalog, setCatalog] = useState<AuditCatalog>([]);
  const [searchError, setSearchError] = useState<string>();
  const [rangeError, setRangeError] = useState<string>();

  const tenantsFor = useCallback(
    (id: string) => (id === ALL ? audit.tenants : audit.tenants.filter((t) => t.id === id)),
    [audit.tenants],
  );
  const selected = useMemo(() => tenantsFor(applied.tenantId), [tenantsFor, applied.tenantId]);
  const chosen = useMemo(() => tenantsFor(draft.tenantId), [tenantsFor, draft.tenantId]);
  const { loading: tenantsLoading, catalog: readCatalog } = audit;
  useEffect(() => {
    if (tenantsLoading) return;
    let active = true;
    readCatalog(chosen).then((services) => active && setCatalog(services));
    return () => {
      active = false;
    };
  }, [tenantsLoading, readCatalog, chosen]);

  const { range } = selectRange(applied.preset, applied.rangeEnd, applied.customFrom, applied.customTo);
  const from = range?.occurredFrom;
  const to = range?.occurredTo;
  const { namespace, action, severity, category, showReads } = applied;
  const { workspaceActorId } = session;
  const query = useMemo((): AuditQuery | null => {
    if (!from || !to) return null;
    // An action searched for by name is shown even when it's one of the workspace's own reads.
    const hideWorkspaceReads = !showReads && !action && workspaceActorId;
    const filters = {
      namespace,
      action,
      severity,
      category,
      excludeActions: hideWorkspaceReads ? WORKSPACE_READ_ACTIONS : undefined,
      excludeActionsBy: hideWorkspaceReads ? workspaceActorId : undefined,
    };
    return {
      occurredFrom: from,
      occurredTo: to,
      ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)),
    };
  }, [from, to, namespace, action, severity, category, showReads, workspaceActorId]);

  const log = useAuditLog({
    tenants: selected,
    source: audit.source,
    query: audit.loading ? null : query,
    pageSize: PAGE_SIZE,
  });
  const allFailed =
    log.rows.length === 0 && log.failedTenantIds.length > 0 && log.failedTenantIds.length === selected.length;
  const tenantNames = new Map(audit.tenants.map((t) => [t.id, t.name]));
  const tenantOptions: FilterOption[] = [
    { value: ALL, label: admin ? 'All tenants' : 'All my tenants' },
    ...audit.tenants.map((t) => ({ value: t.id, label: t.name })),
  ];
  const draftRangeError = selectRange(draft.preset, Date.now(), draft.customFrom, draft.customTo).error;

  const editRange = <K extends 'preset' | 'customFrom' | 'customTo'>(key: K, value: AuditFilters[K]) => {
    edit(key, value);
    setRangeError(undefined);
  };
  const filter = () => {
    const search = resolveSearch(catalog, draft.search);
    const custom = draft.preset === 'custom' ? customRange(draft.customFrom, draft.customTo) : null;
    setSearchError(search.error);
    setRangeError(custom && 'error' in custom ? custom.error : undefined);
    if (search.error || (custom && 'error' in custom)) return;
    apply({ namespace: search.namespace ?? '', action: search.action ?? '' });
  };
  const retry = () => {
    refresh();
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
        <div className="filter-bar filter-bar--fields">
          <FilterDropdown
            name="audit-tenant"
            label="Tenant"
            value={draft.tenantId}
            options={tenantOptions}
            onChange={(value) => edit('tenantId', value)}
          />
          <GoabFormItem label="Service or action" error={searchError}>
            <GoabInput
              name="audit-search"
              type="search"
              leadingIcon="search"
              placeholder="For example user.login"
              value={draft.search}
              width="22rem"
              onChange={(detail) => {
                edit('search', detail.value);
                setSearchError(undefined);
              }}
              onKeyPress={(detail) => detail.key === 'Enter' && filter()}
            />
          </GoabFormItem>
          <FilterDropdown
            name="audit-range"
            label="Time range"
            value={draft.preset}
            options={RANGE_PRESETS}
            onChange={(value) => editRange('preset', (value || DEFAULT_PRESET) as RangePreset)}
          />
          {draft.preset === 'custom' && (
            <>
              <GoabFormItem label="From">
                <GoabDatePicker
                  name="audit-from"
                  value={draft.customFrom}
                  onChange={(detail) => editRange('customFrom', detail.valueStr)}
                />
              </GoabFormItem>
              <GoabFormItem label="To" error={rangeError ?? draftRangeError}>
                <GoabDatePicker
                  name="audit-to"
                  value={draft.customTo}
                  onChange={(detail) => editRange('customTo', detail.valueStr)}
                />
              </GoabFormItem>
            </>
          )}
        </div>
        <div className="filter-bar filter-bar--fields">
          <FilterDropdown
            name="audit-severity"
            label="Severity"
            value={draft.severity}
            options={anyOf('Any severity', SEVERITIES)}
            onChange={(value) => edit('severity', value)}
          />
          <FilterDropdown
            name="audit-category"
            label="Category"
            value={draft.category}
            options={anyOf('Any category', CATEGORIES)}
            onChange={(value) => edit('category', value)}
          />
          <div className="filter-bar__action">
            <GoabButton type="primary" leadingIcon="filter" onClick={filter}>
              Filter
            </GoabButton>
          </div>
        </div>
        <div className="filter-bar">
          <GoabCheckbox
            name="audit-show-reads"
            text="Show audit view events from AUW"
            checked={draft.showReads}
            onChange={(detail) => edit('showReads', detail.checked)}
          />
        </div>

        {log.failedTenantIds.length > 0 && (
          <GoabCallout
            type="important"
            heading={allFailed ? "Audit events couldn't be loaded" : "Some audit events couldn't be loaded"}
          >
            {allFailed ? 'Try again in a moment.' : "Some tenants couldn't be read, so the list may be incomplete."}
            <div className="load-state__retry">
              <GoabButton type="tertiary" size="compact" leadingIcon="refresh" onClick={retry}>
                Try again
              </GoabButton>
            </div>
          </GoabCallout>
        )}

        <LoadState loading={log.loading}>
          {query && !allFailed && log.rows.length === 0 && (
            <EmptyState icon="clipboard" heading="No audit events in this period" />
          )}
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
                      <td>{formatDateTime(row.occurredAt)}</td>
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
