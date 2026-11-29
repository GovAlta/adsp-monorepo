import { useState, useEffect } from 'react';
import type { SessionResponse } from '../types';
import { Overview } from '../views/Overview';
import { MyTenants } from '../views/MyTenants';
import { Services } from '../views/Services';
import { Subscriptions } from '../views/Subscriptions';
import { AuditLog } from '../views/AuditLog';
import { Reports } from '../views/Reports';
import { Feedback } from '../views/Feedback';
import { DataSourceProvider, useDataSource } from '../DataSourceContext';
import { DataSourceToggle } from '../components/DataSourceToggle';

interface AuthenticatedShellProps {
  session: SessionResponse;
  isOperator?: boolean;
}

const NAV_ITEMS = [
  { hash: 'overview', label: 'Overview', icon: '⊞' },
  { hash: 'tenants', label: 'My Tenants', icon: '🏢' },
  { hash: 'services', label: 'Services', icon: '⚙️' },
  { hash: 'subscriptions', label: 'Subscriptions', icon: '🔔' },
  { hash: 'audit', label: 'Audit Log', icon: '📋' },
  { hash: 'reports', label: 'Reports', icon: '📊' },
  { hash: 'feedback', label: 'Feedback', icon: '💬' },
];

function getActiveHash(): string {
  const hash = window.location.hash.replace('#', '');
  return hash || 'overview';
}

function AuthenticatedShellInner({ session, isOperator = false }: AuthenticatedShellProps) {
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
        return <AuditLog session={session} />;
      case 'reports':
        return <Reports session={session} />;
      case 'feedback':
        return <Feedback />;
      default:
        return <Overview session={session} />;
    }
  };

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      {/* Sidebar */}
      <aside
        style={{
          width: sidebarOpen ? '220px' : '56px',
          background: '#00305A',
          color: '#fff',
          display: 'flex',
          flexDirection: 'column',
          flexShrink: 0,
          transition: 'width 0.2s ease',
          overflow: 'hidden',
        }}
      >
        {/* Logo */}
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
              background: '#0070C4',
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
            title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
          >
            A
          </div>
          {sidebarOpen && (
            <div>
              <div style={{ fontWeight: 700, fontSize: '13px', lineHeight: 1.2 }}>ADSP</div>
              <div style={{ fontSize: '11px', opacity: 0.65, lineHeight: 1.2 }}>Unified Workspace</div>
            </div>
          )}
        </div>

        {/* Operator badge */}
        {isOperator && sidebarOpen && (
          <div
            style={{
              margin: '8px 12px',
              background: '#DC2626',
              borderRadius: '6px',
              padding: '4px 10px',
              fontSize: '11px',
              fontWeight: 700,
              letterSpacing: '0.05em',
              textAlign: 'center',
            }}
          >
            OPERATOR MODE
          </div>
        )}

        {/* Nav items */}
        <nav style={{ flex: 1, padding: '8px 0', overflowY: 'auto' }}>
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.hash;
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
                  background: isActive ? 'rgba(0,112,196,0.3)' : 'transparent',
                  borderLeft: isActive ? '3px solid #0070C4' : '3px solid transparent',
                  color: isActive ? '#fff' : 'rgba(255,255,255,0.7)',
                  border: 'none',
                  borderRadius: '0',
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
            <div
              style={{
                opacity: 0.6,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                marginTop: '2px',
              }}
            >
              {session.user.email}
            </div>
          </div>
        )}
      </aside>

      {/* Main content */}
      <main style={{ flex: 1, overflow: 'auto', background: '#f8f9fa' }}>
        {/* Top bar */}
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
            {isOperator && (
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
            )}
            <span style={{ fontSize: '13px', color: '#6B7280' }}>{session.user?.name}</span>
          </div>
        </div>
        <div style={{ padding: '24px' }}>{renderView()}</div>
      </main>
    </div>
  );
}

export function AuthenticatedShell(props: AuthenticatedShellProps) {
  return (
    <DataSourceProvider>
      <AuthenticatedShellInner {...props} />
    </DataSourceProvider>
  );
}
