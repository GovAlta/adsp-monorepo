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
import { DataSourceProvider, useDataSource } from '../DataSourceContext';
import { DataSourceToggle } from '../components/DataSourceToggle';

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
  { hash: 'platform', label: 'Platform Admin', icon: '🛡️', operatorOnly: true },
];

function getActiveHash(): string {
  return window.location.hash.replace('#', '') || 'overview';
}

function OperatorShellInner({ session }: OperatorShellProps) {
  const [activeView, setActiveView] = useState(getActiveHash);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const { source } = useDataSource();

  useEffect(() => {
    const onHashChange = () => setActiveView(getActiveHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = (hash: string) => {
    window.location.hash = hash;
    setActiveView(hash);
  };

  const renderView = () => {
    switch (activeView) {
      case 'overview':
        return <Overview session={session} />;
      case 'tenants':
        return <MyTenants session={session} source={source} />;
      case 'services':
        return <Services source={source} />;
      case 'subscriptions':
        return <Subscriptions source={source} />;
      case 'audit':
        return <AuditLog session={session} source={source} />;
      case 'reports':
        return <Reports session={session} />;
      case 'feedback':
        return <Feedback source={source} />;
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

        <nav style={{ flex: 1, padding: '8px 0', overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
          <div>
            {NAV_ITEMS.map((item) => {
              const isActive = activeView === item.hash;
              const isSpecial = item.operatorOnly;
              return (
                <button
                  key={item.hash}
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
              );
            })}
          </div>

          {sidebarOpen && (
            <div
              style={{
                marginTop: 'auto',
                margin: 'auto 12px 0',
                padding: '12px',
                background: 'rgba(255,255,255,0.06)',
                borderRadius: '8px',
                border: '1px solid rgba(255,255,255,0.1)',
              }}
            >
              <div
                style={{
                  fontSize: '11px',
                  fontWeight: 600,
                  color: 'rgba(255,255,255,0.5)',
                  letterSpacing: '0.08em',
                  marginBottom: '8px',
                }}
              >
                QUICK LINKS
              </div>
              {[
                { label: 'Tenant Management', href: 'https://adsp-dev.gov.ab.ca/admin/tenant-admin' },
                { label: 'ADSP Documentation', href: 'https://govalta.github.io/adsp-monorepo' },
                { label: 'Project Planner', href: 'https://project-planner-service.adsp-dev.gov.ab.ca' },
                { label: 'Support Ticket', href: 'https://github.com/GovAlta/adsp-monorepo/issues' },
              ].map((link) => (
                <a
                  key={link.label}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'block',
                    fontSize: '12px',
                    color: 'rgba(255,255,255,0.7)',
                    padding: '4px 0',
                    textDecoration: 'none',
                  }}
                  onMouseEnter={(e) => ((e.target as HTMLElement).style.color = '#fff')}
                  onMouseLeave={(e) => ((e.target as HTMLElement).style.color = 'rgba(255,255,255,0.7)')}
                >
                  {link.label} →
                </a>
              ))}
            </div>
          )}
        </nav>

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
            <DataSourceToggle />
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

export function OperatorShell({ session }: OperatorShellProps) {
  return (
    <DataSourceProvider>
      <OperatorShellInner session={session} />
    </DataSourceProvider>
  );
}
