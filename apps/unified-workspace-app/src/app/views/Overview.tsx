import { useMemo } from 'react';
import {
  GoabBadge,
  GoabButton,
  GoabContainer,
  GoabGrid,
  GoabLink,
  GoabNotification,
  GoabText,
} from '@abgov/react-components';
import { isPlatformUser } from '../access';
import { presetRange } from '../auditLog/timeRange';
import { useAuditLog } from '../auditLog/useAuditLog';
import { useAuditTenants } from '../auditLog/useAuditTenants';
import { EmptyState } from '../components/EmptyState';
import { LevelBadge } from '../components/LevelBadge';
import { LoadState } from '../components/LoadState';
import { StatTile } from '../components/StatTile';
import { StatusBadge } from '../components/StatusBadge';
import { formatRelativeTime } from '../format';
import { useLinks } from '../links';
import { visibleSections } from '../shells/sections';
import { roleLabel } from '../tenantRoles';
import type { SessionResponse } from '../types';
import type { ApiState } from '../useApi';
import { useApi } from '../useApi';

interface OverviewProps {
  session: SessionResponse;
}

interface RealTenant {
  id: string;
  name: string;
  realm: string;
  status: string;
  // null when the user isn't a member of the tenant.
  roles: string[] | null;
}

type Priority = 'info' | 'warning' | 'critical';

interface Announcement {
  id: string;
  title: string;
  priority: Priority;
  createdAt: string;
}

const DOCUMENTATION_URL = 'https://govalta.github.io/adsp-monorepo';
const TENANT_PREVIEW_COUNT = 6;
// Wide enough for a realm ID (a UUID) on one line, so every tenant card is the same height.
const TENANT_CARD_MIN_WIDTH = '21rem';
const ANNOUNCEMENT_PREVIEW_COUNT = 3;
const RECENT_ACTIVITY_COUNT = 10;

function metric(api: ApiState<unknown>, value: number): { value: string | number; loading: boolean } {
  return { value: api.error ? '–' : value, loading: api.loading };
}

function SectionHeader({
  title,
  count,
  href,
  linkLabel,
}: {
  title: string;
  count?: string;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <div className="section-header">
      <GoabText tag="h2" size="heading-s" mt="none" mb="none">
        {title}
      </GoabText>
      {count && (
        <GoabText tag="span" size="body-xs" color="secondary" mt="none" mb="none">
          {count}
        </GoabText>
      )}
      {href && (
        <span className="section-header__link">
          <GoabLink>
            <a href={href}>{linkLabel}</a>
          </GoabLink>
        </span>
      )}
    </div>
  );
}

export function Overview({ session }: OverviewProps) {
  const { tenantAdminUrl } = useLinks();
  const platformUser = isPlatformUser(session);
  const firstName = (session.user?.name || session.user?.email || '').split(/[\s@]/)[0];

  const tenantsApi = useApi<{ tenants?: RealTenant[] }>('/api/tenants?pageSize=1000');
  const servicesApi = useApi<{ services?: unknown[] }>('/api/discovery?source=real');
  const announcementsApi = useApi<{ announcements?: Announcement[] }>('/api/announcements');
  const recentQuery = useMemo(() => presetRange('24h'), []);
  const auditTenants = useAuditTenants(session, tenantsApi, { ownTenantsOnly: true });
  const recent = useAuditLog({
    tenants: auditTenants.tenants,
    source: auditTenants.source,
    query: auditTenants.loading ? null : recentQuery,
    pageSize: RECENT_ACTIVITY_COUNT,
  });
  const auditTenantNames = new Map(auditTenants.tenants.map((t) => [t.id, t.name]));
  const canOpenAuditLog = visibleSections(session).some((section) => section.hash === 'audit');

  const tenants = tenantsApi.data?.tenants ?? [];
  const myTenants = tenants.filter((t) => t.roles);
  const announcements = announcementsApi.data?.announcements ?? [];
  const criticalAnnouncements = announcements.filter((a) => a.priority === 'critical');
  const criticalCount = criticalAnnouncements.length;
  const latestCritical = criticalAnnouncements[0];

  return (
    <div className="page">
      {criticalCount > 0 && (
        <GoabNotification type="emergency" compact maxContentWidth="100%">
          <span className="critical-banner">
            <strong className="critical-banner__count">
              {criticalCount} critical announcement{criticalCount !== 1 ? 's' : ''}
            </strong>
            {latestCritical && <span className="critical-banner__title">: {latestCritical.title}</span>}
            <a className="critical-banner__link" href="#announcements">
              View all
            </a>
          </span>
        </GoabNotification>
      )}

      <div className="overview__hero">
        <div>
          <GoabText tag="h1" size="heading-l" mt="none" mb="2xs">
            {firstName ? `Welcome back, ${firstName}` : 'Welcome back'}
          </GoabText>
          <GoabText tag="div" size="body-m" color="secondary" mt="none" mb="none">
            Review activity across your authorized tenants and connected digital solutions.
          </GoabText>
        </div>
        {platformUser && <GoabBadge type="success" emphasis="subtle" content="All Systems Operational" />}
      </div>

      <GoabGrid minChildWidth="12rem" gap="m">
        <StatTile label="My Tenants" {...metric(tenantsApi, myTenants.length)} icon="business" tone="info" />
        {platformUser && (
          <StatTile
            label="Total Tenants"
            {...metric(tenantsApi, tenants.length)}
            icon="checkmark-circle"
            tone="success"
          />
        )}
        <StatTile
          label="Platform Services"
          {...metric(servicesApi, servicesApi.data?.services?.length ?? 0)}
          icon="settings"
          tone="info"
        />
        <StatTile
          label="Announcements"
          {...metric(announcementsApi, announcements.length)}
          icon="megaphone"
          tone="info"
        />
      </GoabGrid>

      <div className="overview__split">
        <div className="overview__primary">
          <section>
            <SectionHeader
              title="My Tenants"
              count={tenantsApi.loading || tenantsApi.error ? undefined : `${myTenants.length} total`}
              href="#tenants"
              linkLabel="View all"
            />
            <LoadState loading={tenantsApi.loading} error={tenantsApi.error} onRetry={tenantsApi.reload}>
              {myTenants.length === 0 ? (
                <GoabContainer type="non-interactive">
                  <EmptyState
                    icon="business"
                    heading="You are not linked to any ADSP tenants"
                    description="Request tenant access or contact your administrator."
                  />
                </GoabContainer>
              ) : (
                <GoabGrid minChildWidth={TENANT_CARD_MIN_WIDTH} gap="m">
                  {myTenants.slice(0, TENANT_PREVIEW_COUNT).map((tenant) => (
                    <GoabContainer key={tenant.id} type="non-interactive" padding="compact">
                      <div className="tenant-card">
                        <div className="tenant-card__header">
                          <GoabText tag="h3" size="heading-xs" mt="none" mb="none">
                            {tenant.name}
                          </GoabText>
                          <StatusBadge status={tenant.status} />
                        </div>
                        <div>
                          <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                            Realm ID
                          </GoabText>
                          <GoabText tag="div" size="body-xs" mt="none" mb="none">
                            {tenant.realm}
                          </GoabText>
                        </div>
                        {tenant.roles && (
                          <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                            {roleLabel(tenant.roles)}
                          </GoabText>
                        )}
                        <div>
                          {tenantAdminUrl && (
                            <GoabButton
                              size="compact"
                              trailingIcon="open"
                              onClick={() =>
                                window.open(
                                  `${tenantAdminUrl}/admin?realm=${tenant.realm}`,
                                  '_blank',
                                  'noopener,noreferrer',
                                )
                              }
                            >
                              Manage
                            </GoabButton>
                          )}
                        </div>
                      </div>
                    </GoabContainer>
                  ))}
                </GoabGrid>
              )}
            </LoadState>
          </section>

          <section>
            <SectionHeader
              title="Recent Activity"
              href={canOpenAuditLog ? '#audit' : undefined}
              linkLabel="Full audit log"
            />
            <LoadState loading={auditTenants.loading || recent.loading}>
              {recent.rows.length === 0 ? (
                <GoabContainer type="non-interactive">
                  <EmptyState
                    icon="pulse"
                    heading="No recent activity across your tenants"
                    description="Audit logs, form submissions, and feedback events will appear here once your tenant services are active."
                    action={
                      <GoabButton
                        type="secondary"
                        size="compact"
                        trailingIcon="open"
                        onClick={() => window.open(DOCUMENTATION_URL, '_blank', 'noopener,noreferrer')}
                      >
                        View Documentation
                      </GoabButton>
                    }
                  />
                </GoabContainer>
              ) : (
                <GoabContainer type="non-interactive" padding="compact">
                  <ul className="activity-list">
                    {recent.rows.map((row) => (
                      <li key={`${row.tenantId}:${row.id}`} className="activity-list__item">
                        <LevelBadge level={row.severity} />
                        <div className="activity-list__text">
                          <GoabText tag="div" size="body-s" mt="none" mb="none">
                            <strong>{auditTenantNames.get(row.tenantId) ?? row.tenantId}</strong> · {row.action}
                          </GoabText>
                          <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                            {row.namespace}
                          </GoabText>
                        </div>
                        <GoabText tag="span" size="body-xs" color="secondary" mt="none" mb="none">
                          {formatRelativeTime(row.occurredAt)}
                        </GoabText>
                      </li>
                    ))}
                  </ul>
                </GoabContainer>
              )}
            </LoadState>
          </section>
        </div>

        <aside className="overview__secondary">
          <section>
            <SectionHeader
              title="Platform Updates"
              count={announcements.length > 0 ? `(${announcements.length})` : undefined}
              href="#announcements"
              linkLabel="View all"
            />
            <LoadState
              loading={announcementsApi.loading}
              error={announcementsApi.error}
              onRetry={announcementsApi.reload}
            >
              <GoabContainer type="non-interactive" padding="compact">
                {announcements.length === 0 ? (
                  <EmptyState
                    icon="megaphone"
                    heading="No announcements"
                    description="Platform updates will appear here."
                  />
                ) : (
                  <ul className="activity-list">
                    {announcements.slice(0, ANNOUNCEMENT_PREVIEW_COUNT).map((announcement) => (
                      <li key={announcement.id} className="activity-list__item">
                        <LevelBadge level={announcement.priority} />
                        <div className="activity-list__text">
                          <GoabText tag="div" size="body-s" mt="none" mb="none">
                            {announcement.title}
                          </GoabText>
                          <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                            {formatRelativeTime(announcement.createdAt)}
                          </GoabText>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </GoabContainer>
            </LoadState>
          </section>
        </aside>
      </div>
    </div>
  );
}
