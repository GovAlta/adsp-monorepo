import { useState, useEffect } from 'react';
import type { SessionResponse } from '../types';
import { StatTile } from '../components/StatTile';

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

interface Announcement {
  id: string;
  title: string;
  priority: 'info' | 'warning' | 'critical';
  createdAt: string;
}

const LEVEL_STYLES: Record<string, { bg: string; color: string }> = {
  info: { bg: '#DBEAFE', color: '#1D4ED8' },
  warn: { bg: '#FEF3C7', color: '#92400E' },
  error: { bg: '#FEE2E2', color: '#991B1B' },
};

const ANN_BORDER: Record<string, string> = {
  info: '#3B82F6',
  warning: '#F59E0B',
  critical: '#EF4444',
};

const ANN_BG: Record<string, string> = {
  info: '#EFF6FF',
  warning: '#FFFBEB',
  critical: '#FFF5F5',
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

export function Overview({ session: _session }: OverviewProps) {
  const [tenants, setTenants] = useState<RealTenant[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [serviceCount, setServiceCount] = useState<number | null>(null);
  const [loadingTenants, setLoadingTenants] = useState(true);
  const [loadingEvents, setLoadingEvents] = useState(true);

  useEffect(() => {
    fetch('/api/tenants?source=real')
      .then((r) => r.json())
      .then((d) => setTenants(d.tenants ?? []))
      .catch(() => {})
      .finally(() => setLoadingTenants(false));

    fetch('/api/audit?source=real&top=10')
      .then((r) => r.json())
      .then((d) => setEvents(d.events ?? []))
      .catch(() => {})
      .finally(() => setLoadingEvents(false));

    fetch('/api/discovery?source=real')
      .then((r) => r.json())
      .then((d) => setServiceCount((d.services ?? []).length))
      .catch(() => {});

    fetch('/api/announcements')
      .then((r) => r.json())
      .then((d) => setAnnouncements(d.announcements ?? []))
      .catch(() => {});
  }, []);

  const activeTenants = tenants.filter((t) => t.status === 'active').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Announcements banner — show all, style by priority */}
      {announcements.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {announcements.slice(0, 3).map((a) => (
            <div
              key={a.id}
              style={{
                padding: '12px 16px',
                background: ANN_BG[a.priority] ?? '#EFF6FF',
                borderLeft: `4px solid ${ANN_BORDER[a.priority] ?? '#3B82F6'}`,
                borderRadius: '8px',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <span style={{ fontWeight: 700, color: ANN_BORDER[a.priority] ?? '#3B82F6' }}>
                {a.priority === 'critical' ? '🚨' : a.priority === 'warning' ? '⚠️' : 'ℹ️'}
              </span>
              <span style={{ color: '#374151' }}>
                <strong>{a.title}</strong> · {formatRelativeTime(a.createdAt)}
              </span>
              <a
                href="#announcements"
                onClick={(e) => {
                  e.preventDefault();
                  window.location.hash = 'announcements';
                }}
                style={{ marginLeft: 'auto', color: '#0070C4', fontSize: '12px', textDecoration: 'none' }}
              >
                View all →
              </a>
            </div>
          ))}
        </div>
      )}

      {/* Stat tiles */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '16px' }}>
        <StatTile label="Total Tenants" value={loadingTenants ? '…' : tenants.length} icon="🏢" color="#0070C4" />
        <StatTile label="Active Tenants" value={loadingTenants ? '…' : activeTenants} icon="✅" color="#21A450" />
        <StatTile
          label="Platform Services"
          value={serviceCount === null ? '…' : serviceCount}
          icon="⚙️"
          color="#7C3AED"
        />
        <StatTile label="Announcements" value={announcements.length} icon="📢" color="#D97706" />
      </div>

      {/* Tenant quick list */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: '#111827' }}>
            Tenants
            {!loadingTenants && (
              <span style={{ marginLeft: '8px', fontSize: '13px', fontWeight: 400, color: '#6B7280' }}>
                {tenants.length} total
              </span>
            )}
          </h2>
          <a
            href="#tenants"
            onClick={(e) => {
              e.preventDefault();
              window.location.hash = 'tenants';
            }}
            style={{ fontSize: '13px', color: '#0070C4', textDecoration: 'none' }}
          >
            View all →
          </a>
        </div>
        {loadingTenants ? (
          <div
            style={{
              padding: '24px',
              textAlign: 'center',
              color: '#6B7280',
              background: '#fff',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
            }}
          >
            Loading tenants…
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' }}>
            {tenants.slice(0, 6).map((t) => (
              <div
                key={t.id}
                style={{
                  background: '#fff',
                  borderRadius: '8px',
                  border: '1px solid #e5e7eb',
                  padding: '16px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div style={{ fontWeight: 600, fontSize: '14px', color: '#111827' }}>{t.name}</div>
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: '12px',
                      fontSize: '11px',
                      fontWeight: 600,
                      background: t.status === 'active' ? '#D1FAE5' : '#F3F4F6',
                      color: t.status === 'active' ? '#065F46' : '#6B7280',
                    }}
                  >
                    {t.status}
                  </span>
                </div>
                <code
                  style={{
                    fontSize: '11px',
                    background: '#f3f4f6',
                    padding: '2px 6px',
                    borderRadius: '4px',
                    color: '#374151',
                  }}
                >
                  {t.realm}
                </code>
                {t.adminEmail && <div style={{ fontSize: '12px', color: '#6B7280' }}>{t.adminEmail}</div>}
                <a
                  href={`https://adsp-dev.gov.ab.ca/admin?realm=${t.realm}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    padding: '5px 12px',
                    background: '#0070C4',
                    color: '#fff',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontWeight: 500,
                    textDecoration: 'none',
                    alignSelf: 'flex-start',
                    marginTop: 'auto',
                  }}
                >
                  Open →
                </a>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent Activity */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 300px', gap: '16px' }}>
        <div
          style={{
            background: '#fff',
            borderRadius: '8px',
            border: '1px solid #e5e7eb',
            padding: '20px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#111827' }}>Recent Activity</h3>
            <a
              href="#audit"
              onClick={(e) => {
                e.preventDefault();
                window.location.hash = 'audit';
              }}
              style={{ fontSize: '12px', color: '#0070C4', textDecoration: 'none' }}
            >
              Full audit log →
            </a>
          </div>
          {loadingEvents ? (
            <div style={{ padding: '24px', textAlign: 'center', color: '#6B7280' }}>Loading events…</div>
          ) : events.length === 0 ? (
            <div style={{ padding: '24px', textAlign: 'center', color: '#9CA3AF' }}>No recent activity</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {events.map((event, i) => {
                const lvl = LEVEL_STYLES[event.level] ?? LEVEL_STYLES['info'];
                return (
                  <div
                    key={event.id}
                    style={{
                      display: 'flex',
                      gap: '12px',
                      alignItems: 'center',
                      padding: '10px 0',
                      borderBottom: i < events.length - 1 ? '1px solid #f3f4f6' : 'none',
                    }}
                  >
                    <span
                      style={{
                        padding: '2px 6px',
                        borderRadius: '4px',
                        fontSize: '10px',
                        fontWeight: 700,
                        background: lvl.bg,
                        color: lvl.color,
                        flexShrink: 0,
                      }}
                    >
                      {event.level.toUpperCase()}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: '13px',
                          color: '#374151',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <strong>{event.tenantName}</strong> · {event.action}
                      </div>
                      <div style={{ fontSize: '11px', color: '#9CA3AF', marginTop: '2px' }}>
                        {event.actor} · {event.service}
                      </div>
                    </div>
                    <span style={{ fontSize: '11px', color: '#9CA3AF', flexShrink: 0 }}>
                      {formatRelativeTime(event.timestamp)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          {!loadingEvents && events.length > 0 && (
            <div
              style={{
                marginTop: '12px',
                fontSize: '11px',
                color: '#9CA3AF',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <span
                style={{
                  width: '6px',
                  height: '6px',
                  borderRadius: '50%',
                  background: '#10B981',
                  display: 'inline-block',
                }}
              />
              Live · audit-service-adsp-dev
            </div>
          )}
        </div>

        {/* Platform Status */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              background: '#fff',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
              padding: '20px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            }}
          >
            <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>Platform Status</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
              <div style={{ width: '10px', height: '10px', borderRadius: '50%', background: '#21A450' }} />
              <span style={{ fontSize: '14px', fontWeight: 600, color: '#065F46' }}>All Systems Operational</span>
            </div>
            <div style={{ fontSize: '12px', color: '#6B7280', marginBottom: '12px' }}>adsp-dev environment</div>
            {['Event Service', 'Form Service', 'File Service', 'Notification Service', 'Tenant Service'].map((s) => (
              <div
                key={s}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: '8px',
                  fontSize: '12px',
                }}
              >
                <span style={{ color: '#374151' }}>{s}</span>
                <span style={{ color: '#21A450', fontWeight: 600 }}>✓</span>
              </div>
            ))}
          </div>

          {/* Quick Links */}
          <div
            style={{
              background: '#fff',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
              padding: '20px',
              boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
            }}
          >
            <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>Quick Links</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {[
                { label: 'Project Planner', href: 'https://project-planner-service.adsp-dev.gov.ab.ca', icon: '🗂' },
                {
                  label: 'MCP Server Registry',
                  href: 'https://adsp-sdk-mcp-server-adsp-dev.apps.aro-01.int.gov.ab.ca',
                  icon: '📡',
                },
                { label: 'Grafana Dashboards', href: 'https://grafana-adsp-dev.apps.aro-01.int.gov.ab.ca', icon: '📊' },
                { label: 'Keycloak Admin', href: 'https://access.adsp-dev.gov.ab.ca/auth/admin', icon: '🔐' },
              ].map((link) => (
                <a
                  key={link.label}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 10px',
                    borderRadius: '6px',
                    color: '#374151',
                    textDecoration: 'none',
                    fontSize: '13px',
                  }}
                  onMouseEnter={(e) => {
                    (e.currentTarget as HTMLAnchorElement).style.background = '#F3F4F6';
                  }}
                  onMouseLeave={(e) => {
                    (e.currentTarget as HTMLAnchorElement).style.background = 'transparent';
                  }}
                >
                  <span style={{ fontSize: '14px' }}>{link.icon}</span>
                  <span style={{ flex: 1 }}>{link.label}</span>
                  <span style={{ color: '#9CA3AF', fontSize: '11px' }}>↗</span>
                </a>
              ))}
              <div style={{ borderTop: '1px solid #F3F4F6', marginTop: '4px', paddingTop: '4px' }} />
              <button
                onClick={() => {
                  fetch('/api/auth/logout', { method: 'POST' })
                    .then((r) => r.json())
                    .then((d) => {
                      window.location.href = d.realmLogoutUrl ?? '/';
                    })
                    .catch(() => {
                      window.location.href = '/';
                    });
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 10px',
                  borderRadius: '6px',
                  color: '#DC2626',
                  background: 'transparent',
                  border: 'none',
                  fontSize: '13px',
                  cursor: 'pointer',
                  width: '100%',
                  textAlign: 'left',
                  fontFamily: 'inherit',
                }}
                onMouseEnter={(e) => {
                  (e.currentTarget as HTMLButtonElement).style.background = '#FEF2F2';
                }}
                onMouseLeave={(e) => {
                  (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                }}
              >
                <span style={{ fontSize: '14px' }}>⏏</span>
                <span style={{ flex: 1 }}>Sign out</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
