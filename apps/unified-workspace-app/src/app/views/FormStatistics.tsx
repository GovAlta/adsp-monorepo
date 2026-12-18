import { useEffect, useMemo, useState } from 'react';
import {
  GoabBadge,
  GoabButton,
  GoabCallout,
  GoabDropdown,
  GoabDropdownItem,
  GoabIconButton,
  GoabPagination,
  GoabPopover,
  GoabText,
} from '@abgov/react-components';
import type { GoabBadgeType } from '@abgov/ui-components-common';
import { isPlatformAdmin, isPlatformUser } from '../access';
import { DataTable } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { FilterBar } from '../components/FilterBar';
import { LoadState } from '../components/LoadState';
import { MissingRoleState } from '../components/MissingRoleState';
import { PageHeader } from '../components/PageHeader';
import { useLinks } from '../links';
import type { TenantFailure } from '../tenantFetchAll';
import {
  FORM_ADMIN_ROLE,
  fetchTenantFormDefinitions,
  fetchWorkspaceFormDefinitions,
  readFormDefinitions,
  TENANT_ADMIN_ROLE,
  useReaderTenants,
  type FormAccess,
  type FormDefinitionBatch,
  type FormDefinitionRecord,
  type ReaderTenant,
} from '../tenantRecords';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';

const ALL_TENANTS = 'all';
const MAX_NAMED_FAILURES = 5;
const ROWS_PER_PAGE = 25;

const openInNewTab = (href: string) => window.open(href, '_blank', 'noopener,noreferrer');

const formatCount = (count: number | null) => (count === null ? '–' : count.toLocaleString());

const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' }) : '–';

const ACCESS: Record<FormAccess, { label: string; type: GoabBadgeType }> = {
  anonymous: { label: 'Anonymous', type: 'important' },
  restricted: { label: 'Restricted', type: 'dawn' },
  'signed-in': { label: 'Sign-in', type: 'default' },
};

const readWithOwnToken = (tenant: ReaderTenant): Promise<FormDefinitionBatch> => fetchTenantFormDefinitions([tenant]);

function failedTenantNames(failures: TenantFailure[]): string {
  const names = failures.map(({ tenantName }) => tenantName);
  const named = names.slice(0, MAX_NAMED_FAILURES).join(', ');
  return names.length > MAX_NAMED_FAILURES ? `${named} and ${names.length - MAX_NAMED_FAILURES} more` : named;
}

function DefinitionActions({
  definition,
  roles,
  platformUser,
  platformAdmin,
}: {
  definition: FormDefinitionRecord;
  roles: string[];
  platformUser: boolean;
  platformAdmin: boolean;
}) {
  const { tenantAdminUrl, formAppUrl, formAdminUrl } = useLinks();
  const [popoverKey, setPopoverKey] = useState(0);
  const realm = encodeURIComponent(definition.tenantRealm);
  const id = encodeURIComponent(definition.id);
  const formAdmin = platformAdmin || roles.includes(FORM_ADMIN_ROLE);
  const canOpenFormApp =
    definition.access === 'anonymous' ||
    formAdmin ||
    definition.applicantRoles.some((role) => roles.includes(role));
  const links = [
    {
      label: 'Tenant Management',
      icon: 'business' as const,
      href: (platformUser || roles.includes(TENANT_ADMIN_ROLE)) && tenantAdminUrl,
      path: `/admin/services/form?realm=${realm}`,
    },
    {
      label: 'Form App',
      icon: 'document-text' as const,
      href: canOpenFormApp && formAppUrl,
      path: `/${realm}/${id}`,
    },
    {
      label: 'Form Admin',
      icon: 'shield-checkmark' as const,
      href: formAdmin && formAdminUrl,
      path: `/${realm}/definitions/${id}`,
    },
  ].flatMap(({ href, path, ...link }) => (href ? [{ ...link, href: `${href}${path}` }] : []));

  if (links.length === 0) return null;

  const open = (href: string) => {
    openInNewTab(href);
    setPopoverKey((key) => key + 1);
  };

  return (
    <GoabPopover
      key={popoverKey}
      minWidth="14rem"
      maxWidth="18rem"
      target={
        <GoabIconButton icon="ellipsis-vertical" ariaLabel={`Open ${definition.name} in another app`} />
      }
    >
      <div className="form-statistics__menu-body">
        <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
          Open in
        </GoabText>
        {links.map(({ label, icon, href }) => (
          <GoabButton
            key={label}
            type="primary"
            size="compact"
            leadingIcon={icon}
            trailingIcon="open"
            onClick={() => open(href)}
          >
            {label}
          </GoabButton>
        ))}
      </div>
    </GoabPopover>
  );
}

export function FormStatistics({ session }: { session: SessionResponse }) {
  const admin = isPlatformAdmin(session);
  const platformUser = isPlatformUser(session);
  const reader = useReaderTenants(FORM_ADMIN_ROLE, !admin);
  const allTenants = useApi<{ tenants?: Array<ReaderTenant & { status?: string }> }>(
    admin ? '/api/tenants?pageSize=1000' : null,
  );
  const activeTenants = useMemo(
    () => (allTenants.data?.tenants ?? []).filter((tenant) => tenant.status === 'active'),
    [allTenants.data],
  );
  const tenants = admin ? activeTenants : reader.connected;
  const ready = admin ? !allTenants.loading : !reader.loading;

  const [definitions, setDefinitions] = useState<FormDefinitionRecord[]>([]);
  const [failures, setFailures] = useState<TenantFailure[]>([]);
  const [settled, setSettled] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [tenantFilter, setTenantFilter] = useState(ALL_TENANTS);
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (!ready || reader.missingRole) return;
    let active = true;
    setDefinitions([]);
    setFailures([]);
    setSettled(0);
    setError(null);
    readFormDefinitions(tenants, admin ? fetchWorkspaceFormDefinitions : readWithOwnToken, (batch) => {
      if (!active) return;
      setDefinitions((current) => [...current, ...batch.definitions]);
      setFailures((current) => [...current, ...batch.failures]);
      setSettled((current) => current + 1);
    }).catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [admin, ready, reader.missingRole, tenants]);

  useEffect(() => setPage(1), [search, tenantFilter]);

  const sorted = useMemo(
    () =>
      [...definitions].sort(
        (a, b) => a.tenantName.localeCompare(b.tenantName) || a.name.localeCompare(b.name, undefined, { numeric: true }),
      ),
    [definitions],
  );

  const rolesByRealm = useMemo(
    () => new Map((admin ? (allTenants.data?.tenants ?? []) : reader.tenants).map((t) => [t.realm, t.roles ?? []])),
    [admin, allTenants.data, reader.tenants],
  );

  if (reader.missingRole) {
    return <MissingRoleState page="Form Statistics" roleName="form-admin" />;
  }

  const stillLoading = ready && settled < tenants.length && !error;
  const waitingForFirst = !error && (!ready || (tenants.length > 0 && settled === 0));
  const query = search.trim().toLowerCase();
  const rows = sorted.filter(
    ({ name, tenantName, tenantRealm }) =>
      (tenantFilter === ALL_TENANTS || tenantRealm === tenantFilter) &&
      (!query || name.toLowerCase().includes(query) || tenantName.toLowerCase().includes(query)),
  );
  const visibleRows = rows.slice((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE);
  const tenantOptions = Array.from(new Map(definitions.map((d) => [d.tenantRealm, d.tenantName]))).sort(([, a], [, b]) =>
    a.localeCompare(b),
  );
  const countsKnown = definitions.every(({ submissionCount }) => submissionCount !== null);
  const totalSubmissions = definitions.reduce((sum, { submissionCount }) => sum + (submissionCount ?? 0), 0);
  const tenantCount = tenantOptions.length;
  const pagination = (
    <GoabPagination
      itemCount={rows.length}
      perPageCount={ROWS_PER_PAGE}
      pageNumber={page}
      onChange={(detail) => setPage(detail.page)}
    />
  );

  return (
    <div className="page">
      <PageHeader
        title="Form Statistics"
        description={
          admin
            ? 'Form definitions and their submission counts across all tenants'
            : 'Form definitions and their submission counts in the tenants where you hold the form-admin role'
        }
        actions={
          definitions.length > 0 ? (
            <div className="form-statistics__filters">
              <FilterBar search={search} onSearch={setSearch} placeholder="Search by form or tenant">
                <GoabDropdown
                  name="tenant"
                  ariaLabel="Filter by tenant"
                  value={tenantFilter}
                  width="14rem"
                  onChange={(detail) => setTenantFilter(detail.value ?? ALL_TENANTS)}
                >
                  <GoabDropdownItem value={ALL_TENANTS} label="All tenants" />
                  {tenantOptions.map(([realm, name]) => (
                    <GoabDropdownItem key={realm} value={realm} label={name} />
                  ))}
                </GoabDropdown>
              </FilterBar>
            </div>
          ) : undefined
        }
      />

      <LoadState loading={waitingForFirst} error={error ?? reader.error ?? allTenants.error}>
        {failures.length > 0 && (
          <GoabCallout type="important">Couldn't load form definitions for {failedTenantNames(failures)}.</GoabCallout>
        )}
        {stillLoading && (
          <GoabCallout type="information">
            Still loading form definitions for {tenants.length - settled} tenant
            {tenants.length - settled === 1 ? '' : 's'}…
          </GoabCallout>
        )}

        {definitions.length > 0 && (
          <div className="form-statistics__summary">
            <div className="form-statistics__badges">
              <GoabBadge
                type="information"
                emphasis="subtle"
                content={`${definitions.length.toLocaleString()} form definitions`}
              />
              {countsKnown && (
                <GoabBadge
                  type="success"
                  emphasis="subtle"
                  content={`${totalSubmissions.toLocaleString()} submissions`}
                />
              )}
              <GoabBadge
                type="information"
                emphasis="subtle"
                content={`${tenantCount} tenant${tenantCount === 1 ? '' : 's'} with forms`}
              />
            </div>
            {rows.length > ROWS_PER_PAGE && pagination}
          </div>
        )}

        {definitions.length === 0 ? (
          !stillLoading && <EmptyState icon="document-text" heading="No form definitions found" />
        ) : rows.length === 0 ? (
          <EmptyState
            icon="document-text"
            heading={search ? `No form definitions match "${search}"` : 'No form definitions in this tenant'}
          />
        ) : (
          <>
            <div className="form-statistics__table">
              <DataTable>
                <thead>
                  <tr>
                    <th>Form Definition</th>
                    <th>Description</th>
                    <th>Tenant</th>
                    <th>Submissions</th>
                    <th>Last updated</th>
                    <th>Access</th>
                    <th className="form-statistics__menu">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((definition) => (
                    <tr key={`${definition.tenantRealm}/${definition.id}`}>
                      <td>
                        <strong>{definition.name}</strong>
                      </td>
                      <td>
                        {definition.description && (
                          <div className="form-statistics__description" title={definition.description}>
                            {definition.description}
                          </div>
                        )}
                      </td>
                      <td>{definition.tenantName}</td>
                      <td>{formatCount(definition.submissionCount)}</td>
                      <td>{formatDate(definition.lastUpdated)}</td>
                      <td>
                        <GoabBadge
                          type={ACCESS[definition.access].type}
                          emphasis="subtle"
                          content={ACCESS[definition.access].label}
                        />
                      </td>
                      <td className="form-statistics__menu">
                        <DefinitionActions
                          definition={definition}
                          roles={rolesByRealm.get(definition.tenantRealm) ?? []}
                          platformUser={platformUser}
                          platformAdmin={admin}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
            {rows.length > ROWS_PER_PAGE && pagination}
          </>
        )}
      </LoadState>
    </div>
  );
}
