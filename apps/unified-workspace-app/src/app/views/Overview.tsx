import {
  GoabBadge,
  GoabButton,
  GoabContainer,
  GoabGrid,
  GoabLink,
  GoabNotification,
  GoabText,
} from '@abgov/react-components';
import type { GoabNotificationType } from '@abgov/ui-components-common';
import { isPlatformUser } from '../access';
import { EmptyState } from '../components/EmptyState';
import { LevelBadge } from '../components/LevelBadge';
import { LoadState } from '../components/LoadState';
import { StatTile } from '../components/StatTile';
import { StatusBadge } from '../components/StatusBadge';
import { formatRelativeTime } from '../format';
import { useLinks } from '../links';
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
  adminEmail?: string;
}

interface AuditEvent {
  id: string;
  tenantName: string;
  actor: string;
  service: string;
  action: string;
  level: string;
  timestamp: string;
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
const ANNOUNCEMENT_PREVIEW_COUNT = 3;

const NOTIFICATION_TYPE: Record<Priority, GoabNotificationType> = {
  info: 'information',
  warning: 'important',
  critical: 'emergency',
};

function metric(api: ApiState<unknown>, value: number): string | number {
  if (api.loading) return '…';
  return api.error ? '–' : value;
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
          <GoabLink trailingIcon="arrow-forward">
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

  const tenantsApi = useApi<{ tenants?: RealTenant[] }>('/api/tenants?source=real');
  const eventsApi = useApi<{ events?: AuditEvent[] }>(platformUser ? '/api/audit?source=real&top=10' : null);
  const servicesApi = useApi<{ services?: unknown[] }>('/api/discovery?source=real');
  const announcementsApi = useApi<{ announcements?: Announcement[] }>('/api/announcements');

  const tenants = tenantsApi.data?.tenants ?? [];
  const events = eventsApi.data?.events ?? [];
  const announcements = announcementsApi.data?.announcements ?? [];
  const activeTenants = tenants.filter((t) => t.status === 'active').length;
  const alerts = announcements.filter((a) => a.priority === 'critical').slice(0, 2);
  const tenantsLabel = platformUser ? 'Total Tenants' : 'My Tenants';

  return (
    <div className="page">
      {alerts.map((alert) => (
        <GoabNotification key={alert.id} type={NOTIFICATION_TYPE[alert.priority]} compact maxContentWidth="100%">
          <strong>{alert.title}</strong> · {formatRelativeTime(alert.createdAt)} · <a href="#announcements">View all</a>
        </GoabNotification>
      ))}

      <div className="overview__hero">
        <div>
          <GoabText tag="h1" size="heading-l" mt="none" mb="2xs">
            {firstName ? `Welcome back, ${firstName}` : 'Welcome back'}
          </GoabText>
          <GoabText tag="div" size="body-m" color="secondary" mt="none" mb="none">
            Review activity across your authorized tenants and connected digital solutions.
          </GoabText>
        </div>
        {platformUser && (
          <GoabBadge type="success" emphasis="subtle" iconType="checkmark-circle" content="All Systems Operational" />
        )}
      </div>

      <GoabGrid minChildWidth="12rem" gap="m">
        <StatTile label={tenantsLabel} value={metric(tenantsApi, tenants.length)} icon="business" tone="info" />
        <StatTile
          label="Active Tenants"
          value={metric(tenantsApi, activeTenants)}
          icon="checkmark-circle"
          tone="success"
        />
        <StatTile
          label="Platform Services"
          value={metric(servicesApi, servicesApi.data?.services?.length ?? 0)}
          icon="settings"
          tone="info"
        />
        <StatTile
          label="Announcements"
          value={metric(announcementsApi, announcements.length)}
          icon="megaphone"
          tone="info"
        />
      </GoabGrid>

      <div className="overview__split">
        <div className="overview__primary">
          <section>
            <SectionHeader
              title={tenantsLabel}
              count={tenantsApi.loading || tenantsApi.error ? undefined : `${tenants.length} total`}
              href="#tenants"
              linkLabel="View all"
            />
            <LoadState loading={tenantsApi.loading} error={tenantsApi.error} onRetry={tenantsApi.reload}>
              {tenants.length === 0 ? (
                <GoabContainer type="non-interactive">
                  <EmptyState
                    icon="business"
                    heading="You are not linked to any ADSP tenants"
                    description="Request tenant access or contact your administrator."
                  />
                </GoabContainer>
              ) : (
                <GoabGrid minChildWidth="16rem" gap="m">
                  {tenants.slice(0, TENANT_PREVIEW_COUNT).map((tenant) => (
                    <GoabContainer key={tenant.id} type="non-interactive" padding="compact">
                      <div className="tenant-card">
                        <div className="tenant-card__header">
                          <GoabText tag="h3" size="heading-xs" mt="none" mb="none">
                            {tenant.name}
                          </GoabText>
                          <StatusBadge status={tenant.status} />
                        </div>
                        <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                          Realm: {tenant.realm}
                        </GoabText>
                        {tenant.adminEmail && (
                          <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                            {tenant.adminEmail}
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
                              Open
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
              href={platformUser ? '#audit' : undefined}
              linkLabel="Full audit log"
            />
            <LoadState loading={eventsApi.loading} error={eventsApi.error} onRetry={eventsApi.reload}>
              {events.length === 0 ? (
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
                    {events.map((event) => (
                      <li key={event.id} className="activity-list__item">
                        <LevelBadge level={event.level} />
                        <div className="activity-list__text">
                          <GoabText tag="div" size="body-s" mt="none" mb="none">
                            <strong>{event.tenantName}</strong> · {event.action}
                          </GoabText>
                          <GoabText tag="div" size="body-xs" color="secondary" mt="none" mb="none">
                            {event.actor} · {event.service}
                          </GoabText>
                        </div>
                        <GoabText tag="span" size="body-xs" color="secondary" mt="none" mb="none">
                          {formatRelativeTime(event.timestamp)}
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
            <SectionHeader title="Platform Updates" href="#announcements" linkLabel="View all" />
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
