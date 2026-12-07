import { useState, useEffect } from 'react';
import {
  GoabBadge,
  GoabButton,
  GoabContainer,
  GoabGrid,
  GoabLink,
  GoabNotification,
  GoabSkeleton,
  GoabText,
} from '@abgov/react-components';
import type { GoabBadgeType, GoabNotificationType } from '@abgov/ui-components-common';
import { EmptyState } from '../components/EmptyState';
import { StatTile } from '../components/StatTile';
import { useLinks } from '../links';
import type { SessionResponse } from '../types';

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

const PRIORITY_BADGE: Record<Priority, GoabBadgeType> = {
  info: 'information',
  warning: 'important',
  critical: 'emergency',
};

const LEVEL_BADGE: Record<string, GoabBadgeType> = {
  info: 'information',
  warn: 'important',
  error: 'emergency',
};

function formatRelativeTime(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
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
  const [tenants, setTenants] = useState<RealTenant[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [serviceCount, setServiceCount] = useState<number | null>(null);
  const [loadingTenants, setLoadingTenants] = useState(true);
  const [loadingEvents, setLoadingEvents] = useState(true);

  const isPlatformUser = session.platformRole === 'admin' || session.platformRole === 'operator';
  const firstName = (session.user?.name || session.user?.email || '').split(/[\s@]/)[0];

  useEffect(() => {
    fetch('/api/tenants?source=real')
      .then((r) => r.json())
      .then((d) => setTenants(d.tenants ?? []))
      .catch(() => undefined)
      .finally(() => setLoadingTenants(false));

    fetch('/api/audit?source=real&top=10')
      .then((r) => r.json())
      .then((d) => setEvents(d.events ?? []))
      .catch(() => undefined)
      .finally(() => setLoadingEvents(false));

    fetch('/api/discovery?source=real')
      .then((r) => r.json())
      .then((d) => setServiceCount((d.services ?? []).length))
      .catch(() => undefined);

    fetch('/api/announcements')
      .then((r) => r.json())
      .then((d) => setAnnouncements(d.announcements ?? []))
      .catch(() => undefined);
  }, []);

  const activeTenants = tenants.filter((t) => t.status === 'active').length;
  const alerts = announcements.filter((a) => a.priority === 'critical').slice(0, 2);
  const tenantsLabel = isPlatformUser ? 'Total Tenants' : 'My Tenants';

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
        {isPlatformUser && (
          <GoabBadge type="success" emphasis="subtle" iconType="checkmark-circle" content="All Systems Operational" />
        )}
      </div>

      <GoabGrid minChildWidth="12rem" gap="m">
        <StatTile label={tenantsLabel} value={loadingTenants ? '…' : tenants.length} icon="business" tone="info" />
        <StatTile
          label="Active Tenants"
          value={loadingTenants ? '…' : activeTenants}
          icon="checkmark-circle"
          tone="success"
        />
        <StatTile
          label="Platform Services"
          value={serviceCount === null ? '…' : serviceCount}
          icon="settings"
          tone="info"
        />
        <StatTile label="Announcements" value={announcements.length} icon="megaphone" tone="info" />
      </GoabGrid>

      <div className="overview__split">
        <div className="overview__primary">
          <section>
            <SectionHeader
              title={tenantsLabel}
              count={loadingTenants ? undefined : `${tenants.length} total`}
              href="#tenants"
              linkLabel="View all"
            />
            {loadingTenants && <GoabSkeleton type="card" />}
            {!loadingTenants && tenants.length === 0 && (
              <GoabContainer type="non-interactive">
                <EmptyState
                  icon="business"
                  heading="You are not linked to any ADSP tenants"
                  description="Request tenant access or contact your administrator."
                />
              </GoabContainer>
            )}
            {!loadingTenants && tenants.length > 0 && (
              <GoabGrid minChildWidth="16rem" gap="m">
                {tenants.slice(0, TENANT_PREVIEW_COUNT).map((tenant) => (
                  <GoabContainer key={tenant.id} type="non-interactive" padding="compact">
                    <div className="tenant-card">
                      <div className="tenant-card__header">
                        <GoabText tag="h3" size="heading-xs" mt="none" mb="none">
                          {tenant.name}
                        </GoabText>
                        <GoabBadge
                          type={tenant.status === 'active' ? 'success' : 'archived'}
                          emphasis="subtle"
                          content={tenant.status}
                        />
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
          </section>

          <section>
            <SectionHeader
              title="Recent Activity"
              href={isPlatformUser ? '#audit' : undefined}
              linkLabel="Full audit log"
            />
            {loadingEvents && <GoabSkeleton type="card" />}
            {!loadingEvents && events.length === 0 && (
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
            )}
            {!loadingEvents && events.length > 0 && (
              <GoabContainer type="non-interactive" padding="compact">
                <ul className="activity-list">
                  {events.map((event) => (
                    <li key={event.id} className="activity-list__item">
                      <GoabBadge
                        type={LEVEL_BADGE[event.level] ?? 'information'}
                        emphasis="subtle"
                        content={event.level.toUpperCase()}
                      />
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
          </section>
        </div>

        <aside className="overview__secondary">
          <section>
            <SectionHeader title="Platform Updates" href="#announcements" linkLabel="View all" />
            <GoabContainer type="non-interactive" padding="compact">
              {announcements.length === 0 && (
                <EmptyState
                  icon="megaphone"
                  heading="No announcements"
                  description="Platform updates will appear here."
                />
              )}
              {announcements.length > 0 && (
                <ul className="activity-list">
                  {announcements.slice(0, ANNOUNCEMENT_PREVIEW_COUNT).map((announcement) => (
                    <li key={announcement.id} className="activity-list__item">
                      <GoabBadge
                        type={PRIORITY_BADGE[announcement.priority] ?? 'information'}
                        emphasis="subtle"
                        content={announcement.priority.toUpperCase()}
                      />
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
          </section>
        </aside>
      </div>
    </div>
  );
}
