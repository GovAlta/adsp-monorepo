import { useState, useEffect } from 'react';
import type { SessionResponse } from '../types';
import { Overview } from '../views/Overview';
import { MyTenants } from '../views/MyTenants';
import { Services } from '../views/Services';
import { Subscriptions } from '../views/Subscriptions';
import { AuditLog } from '../views/AuditLog';
import { Reports } from '../views/Reports';
import { Feedback } from '../views/Feedback';
import { PlatformAdmin } from '../views/PlatformAdmin';
import { Announcements } from '../views/Announcements';

interface OperatorShellProps {
  session: SessionResponse;
}

const NAV_ITEMS = [
  { hash: 'overview', label: 'Overview', icon: '⊞' },
  { hash: 'tenants', label: 'All Tenants', icon: '🏢' },
  { hash: 'services', label: 'Services', icon: '⚙️' },
  { hash: 'subscriptions', label: 'Subscriptions', icon: '🔔' },
  { hash: 'audit', label: 'Audit Log', icon: '📋' },
  { hash: 'reports', label: 'Reports', icon: '📊' },
  { hash: 'feedback', label: 'Feedback', icon: '💬' },
  { hash: 'announcements', label: 'Announcements', icon: '📢' },
  { hash: 'platform', label: 'Platform Admin', icon: '🛡️', operatorOnly: true },
];

interface QuickLink {
  label: string;
  icon: string;
  external: boolean;
  href?: string;
  hash?: string;
}

const QUICK_LINKS: QuickLink[] = [
  { label: 'Project Planner', href: 'https://project-planner-service.adsp-dev.gov.ab.ca', icon: '🗂', external: true },
  {
    label: 'MCP Server Registry',
    href: 'https://adsp-sdk-mcp-server-adsp-dev.apps.aro-01.int.gov.ab.ca',
    icon: '📡',
    external: true,
  },
  {
    label: 'Grafana Dashboards',
    href: 'https://grafana-adsp-dev.apps.aro-01.int.gov.ab.ca',
    icon: '📊',
    external: true,
  },
  { label: 'Keycloak Admin', href: 'https://access.adsp-dev.gov.ab.ca/auth/admin', icon: '🔐', external: true },
  { label: 'Service Reports', hash: 'reports', icon: '📈', external: false },
];

interface Notification {
  id: string;
  title: string;
  body: string;
  priority: 'info' | 'warning' | 'critical';
  createdAt: string;
  author: string;
}

const NOTIF_COLOR: Record<string, string> = {
  info: '#3B82F6',
  warning: '#F59E0B',
  critical: '#EF4444',
};

function formatNotifTime(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function getActiveHash(): string {
  return window.location.hash.replace('#', '') || 'overview';
}

export function OperatorShell({ session }: OperatorShellProps) {
  const [activeView, setActiveView] = useState(getActiveHash);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    const onHashChange = () => setActiveView(getActiveHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    try {
      const stored = localStorage.getItem('uw-read-notif-ids');
      if (stored) setReadIds(new Set(JSON.parse(stored) as string[]));
    } catch {}
    fetch('/api/announcements')
      .then((r) => r.json())
      .then((d) => setNotifications(d.announcements ?? []))
      .catch(() => {});
  }, []);

  const unreadCount = notifications.filter((n) => !readIds.has(n.id)).length;

  const markAllRead = () => {
    const ids = notifications.map((n) => n.id);
    setReadIds(new Set(ids));
    try {
      localStorage.setItem('uw-read-notif-ids', JSON.stringify(ids));
    } catch {}
  };

  const navigate = (hash: string) => {
    window.location.hash = hash;
    setActiveView(hash);
  };

  const renderView = () => {
    switch (activeView) {
      case 'overview':
        return <Overview session={session} />;
      case 'tenants':
        return <MyTenants session={session} />;
      case 'services':
        return <Services />;
      case 'subscriptions':
        return <Subscriptions />;
      case 'audit':
        return <AuditLog session={session} />;
      case 'reports':
        return <Reports session={session} />;
      case 'feedback':
        return <Feedback />;
      case 'announcements':
        return <Announcements session={session} />;
      case 'platform':
        return <PlatformAdmin />;
      default:
        return <Overview session={session} />;
    }
  };

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      <aside
        style={{
          width: sidebarOpen ? '220px' : '56px',
          background: '#1a0a0a',
          color: '#fff',
          display: 'flex',
          flexDirection: 'column',
          flexShrink: 0,
          transition: 'width 0.2s ease',
          overflow: 'hidden',
        }}
      >
        {/* Logo / toggle */}
        <div
          style={{
            padding: '16px',
            borderBottom: '1px solid rgba(255,255,255,0.1)',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            minHeight: '64px',
          }}
        >
          <div
            style={{
              width: '32px',
              height: '32px',
              background: '#DC2626',
              borderRadius: '6px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: '14px',
              flexShrink: 0,
              cursor: 'pointer',
            }}
            onClick={() => setSidebarOpen((v) => !v)}
          >
            A
          </div>
          {sidebarOpen && (
            <div>
              <div style={{ fontWeight: 700, fontSize: '13px', lineHeight: 1.2 }}>ADSP</div>
              <div style={{ fontSize: '11px', opacity: 0.65 }}>Unified Workspace</div>
            </div>
          )}
        </div>

        {sidebarOpen && (
          <div
            style={{
              margin: '8px 12px',
              background: '#DC2626',
              borderRadius: '6px',
              padding: '4px 10px',
              fontSize: '11px',
              fontWeight: 700,
              letterSpacing: '0.08em',
              textAlign: 'center',
            }}
          >
            ⚠ OPERATOR MODE
          </div>
        )}

        {/* Nav */}
        <nav style={{ flex: 1, padding: '8px 0', overflowY: 'auto' }}>
          {NAV_ITEMS.map((item) => {
            /* Insert separator + quick links after 'feedback' */
            const isFeedback = item.hash === 'feedback';
            const isActive = activeView === item.hash;
            const isSpecial = item.operatorOnly;
            return (
              <div key={item.hash}>
                <button
                  onClick={() => navigate(item.hash)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: sidebarOpen ? '10px 16px' : '10px 12px',
                    background: isActive ? 'rgba(220,38,38,0.25)' : 'transparent',
                    borderLeft: isActive
                      ? '3px solid #DC2626'
                      : isSpecial
                        ? '3px solid rgba(220,38,38,0.4)'
                        : '3px solid transparent',
                    color: isActive ? '#fff' : isSpecial ? '#FCA5A5' : 'rgba(255,255,255,0.7)',
                    border: 'none',
                    fontSize: '13px',
                    fontWeight: isActive ? 600 : 400,
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'background 0.1s',
                    justifyContent: sidebarOpen ? 'flex-start' : 'center',
                    whiteSpace: 'nowrap',
                  }}
                  title={!sidebarOpen ? item.label : undefined}
                >
                  <span style={{ fontSize: '15px', flexShrink: 0 }}>{item.icon}</span>
                  {sidebarOpen && item.label}
                </button>

                {/* Quick Links section — appears right after Feedback */}
                {isFeedback && (
                  <>
                    <div
                      style={{
                        margin: sidebarOpen ? '10px 16px' : '10px 8px',
                        borderTop: '1px solid rgba(255,255,255,0.12)',
                      }}
                    />
                    {sidebarOpen && (
                      <div
                        style={{
                          padding: '0 16px 4px',
                          fontSize: '10px',
                          fontWeight: 700,
                          letterSpacing: '0.1em',
                          color: 'rgba(255,255,255,0.35)',
                        }}
                      >
                        QUICK LINKS
                      </div>
                    )}
                    {QUICK_LINKS.map((link) =>
                      link.external ? (
                        <a
                          key={link.label}
                          href={link.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                            padding: sidebarOpen ? '8px 16px' : '8px 12px',
                            color: 'rgba(255,255,255,0.55)',
                            fontSize: '12px',
                            textDecoration: 'none',
                            borderLeft: '3px solid transparent',
                            transition: 'color 0.1s',
                            whiteSpace: 'nowrap',
                            justifyContent: sidebarOpen ? 'flex-start' : 'center',
                          }}
                          onMouseEnter={(e) => {
                            (e.currentTarget as HTMLAnchorElement).style.color = 'rgba(255,255,255,0.9)';
                          }}
                          onMouseLeave={(e) => {
                            (e.currentTarget as HTMLAnchorElement).style.color = 'rgba(255,255,255,0.55)';
                          }}
                          title={!sidebarOpen ? link.label : undefined}
                        >
                          <span style={{ fontSize: '14px', flexShrink: 0 }}>{link.icon}</span>
                          {sidebarOpen && (
                            <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                              {link.label}
                              <span style={{ opacity: 0.5, fontSize: '10px' }}>↗</span>
                            </span>
                          )}
                        </a>
                      ) : (
                        <button
                          key={link.label}
                          onClick={() => navigate(link.hash!)}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '10px',
                            padding: sidebarOpen ? '8px 16px' : '8px 12px',
                            color: 'rgba(255,255,255,0.55)',
                            fontSize: '12px',
                            background: 'transparent',
                            border: 'none',
                            borderLeft: '3px solid transparent',
                            cursor: 'pointer',
                            textAlign: 'left',
                            whiteSpace: 'nowrap',
                            justifyContent: sidebarOpen ? 'flex-start' : 'center',
                          }}
                          onMouseEnter={(e) => {
                            (e.currentTarget as HTMLButtonElement).style.color = 'rgba(255,255,255,0.9)';
                          }}
                          onMouseLeave={(e) => {
                            (e.currentTarget as HTMLButtonElement).style.color = 'rgba(255,255,255,0.55)';
                          }}
                          title={!sidebarOpen ? link.label : undefined}
                        >
                          <span style={{ fontSize: '14px', flexShrink: 0 }}>{link.icon}</span>
                          {sidebarOpen && (
                            <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                              {link.label}
                              <span style={{ opacity: 0.5, fontSize: '10px' }}>→</span>
                            </span>
                          )}
                        </button>
                      ),
                    )}
                    <div
                      style={{
                        margin: sidebarOpen ? '10px 16px' : '10px 8px',
                        borderTop: '1px solid rgba(255,255,255,0.12)',
                      }}
                    />
                  </>
                )}
              </div>
            );
          })}
        </nav>

        {/* User info */}
        {sidebarOpen && session.user && (
          <div style={{ padding: '12px 16px', borderTop: '1px solid rgba(255,255,255,0.1)', fontSize: '12px' }}>
            <div
              style={{
                fontWeight: 500,
                opacity: 0.9,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {session.user.name}
            </div>
            <div style={{ opacity: 0.6, fontSize: '11px', marginTop: '2px' }}>platform:operator</div>
          </div>
        )}
      </aside>

      <main style={{ flex: 1, overflow: 'auto', background: '#f8f9fa' }}>
        <div
          style={{
            background: '#fff',
            borderBottom: '1px solid #e5e7eb',
            padding: '0 24px',
            height: '56px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            position: 'sticky',
            top: 0,
            zIndex: 10,
          }}
        >
          <h1 style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: '#111827' }}>
            {NAV_ITEMS.find((n) => n.hash === activeView)?.label ?? 'Overview'}
          </h1>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            {/* Notifications bell */}
            <div style={{ position: 'relative' }}>
              <button
                onClick={() => {
                  setNotifOpen((v) => !v);
                  if (!notifOpen) markAllRead();
                }}
                style={{
                  position: 'relative',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: '4px 8px',
                  fontSize: '18px',
                  lineHeight: 1,
                }}
                title="Notifications"
              >
                🔔
                {unreadCount > 0 && (
                  <span
                    style={{
                      position: 'absolute',
                      top: '0',
                      right: '0',
                      background: '#DC2626',
                      color: '#fff',
                      borderRadius: '50%',
                      width: '16px',
                      height: '16px',
                      fontSize: '10px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 700,
                    }}
                  >
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 'calc(100% + 8px)',
                    width: '360px',
                    background: '#fff',
                    border: '1px solid #e5e7eb',
                    borderRadius: '12px',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
                    zIndex: 200,
                    maxHeight: '480px',
                    overflowY: 'auto',
                  }}
                >
                  <div
                    style={{
                      padding: '14px 16px',
                      borderBottom: '1px solid #e5e7eb',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <span style={{ fontWeight: 600, fontSize: '14px', color: '#111827' }}>Notifications</span>
                    <button
                      onClick={() => setNotifOpen(false)}
                      style={{
                        background: 'none',
                        border: 'none',
                        fontSize: '18px',
                        cursor: 'pointer',
                        color: '#6B7280',
                        lineHeight: 1,
                      }}
                    >
                      ×
                    </button>
                  </div>
                  {notifications.length === 0 ? (
                    <div style={{ padding: '32px', textAlign: 'center', color: '#9CA3AF', fontSize: '13px' }}>
                      No notifications
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        style={{
                          padding: '14px 16px',
                          borderBottom: '1px solid #f3f4f6',
                          display: 'flex',
                          gap: '10px',
                          alignItems: 'flex-start',
                        }}
                      >
                        <span style={{ fontSize: '14px', flexShrink: 0, marginTop: '1px' }}>
                          {n.priority === 'critical' ? '🚨' : n.priority === 'warning' ? '⚠️' : 'ℹ️'}
                        </span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: '13px', color: '#111827' }}>{n.title}</div>
                          <div
                            style={{
                              fontSize: '12px',
                              color: '#6B7280',
                              marginTop: '2px',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {n.body}
                          </div>
                          <div style={{ fontSize: '11px', color: '#9CA3AF', marginTop: '4px' }}>
                            {formatNotifTime(n.createdAt)} · {n.author}
                          </div>
                        </div>
                        <span
                          style={{
                            width: '8px',
                            height: '8px',
                            borderRadius: '50%',
                            background: NOTIF_COLOR[n.priority] ?? '#3B82F6',
                            flexShrink: 0,
                            marginTop: '5px',
                          }}
                        />
                      </div>
                    ))
                  )}
                  <div style={{ padding: '12px 16px', borderTop: '1px solid #e5e7eb', textAlign: 'center' }}>
                    <button
                      onClick={() => {
                        setNotifOpen(false);
                        navigate('announcements');
                      }}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: '#0070C4',
                        fontSize: '13px',
                        cursor: 'pointer',
                        fontWeight: 500,
                      }}
                    >
                      View all announcements →
                    </button>
                  </div>
                </div>
              )}
            </div>
            <span
              style={{
                padding: '2px 8px',
                background: '#FEE2E2',
                color: '#991B1B',
                borderRadius: '4px',
                fontSize: '11px',
                fontWeight: 700,
              }}
            >
              Operator
            </span>
            <span style={{ fontSize: '13px', color: '#6B7280' }}>{session.user?.name}</span>
          </div>
        </div>
        <div style={{ padding: '24px' }}>{renderView()}</div>
      </main>
    </div>
  );
}
