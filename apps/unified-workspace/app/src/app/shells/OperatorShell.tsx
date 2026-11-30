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
import { EventLogs } from '../views/EventLogs';
import { NotificationsView } from '../views/NotificationsView';
import { FormAdmin } from '../views/FormAdmin';

interface OperatorShellProps {
  session: SessionResponse;
}

const NAV_ITEMS = [
  { hash: 'overview', label: 'Overview', icon: '⊞', section: 'NAVIGATION' },
  { hash: 'tenants', label: 'My Tenants', icon: '🏢', section: 'NAVIGATION' },
  { hash: 'services', label: 'Services', icon: '⚙️', section: 'NAVIGATION' },
  { hash: 'subscriptions', label: 'Subscriptions', icon: '🔔', section: 'NAVIGATION' },
  { hash: 'notifications', label: 'Notifications', icon: '📨', section: 'NAVIGATION' },
  { hash: 'forms', label: 'Form Admin', icon: '📝', section: 'NAVIGATION' },
  { hash: 'events', label: 'Event Logs', icon: '📡', section: 'NAVIGATION' },
  { hash: 'audit', label: 'Audit Log', icon: '📋', section: 'NAVIGATION' },
  { hash: 'reports', label: 'Reports', icon: '📊', section: 'NAVIGATION' },
  { hash: 'feedback', label: 'Feedback', icon: '💬', section: 'NAVIGATION' },
  { hash: 'announcements', label: 'Announcements', icon: '📢', section: 'NAVIGATION' },
  { hash: 'platform', label: 'Platform Admin', icon: '🛡️', section: 'ADMIN' },
];

const QUICK_LINK_GROUPS: Array<{
  id: string;
  label: string;
  icon: string;
  links: Array<{ label: string; href: string }>;
}> = [
  {
    id: 'apps-dev',
    label: 'Apps — DEV',
    icon: '🖥️',
    links: [
      { label: 'Tenant Management', href: 'https://adsp-dev.gov.ab.ca' },
      { label: 'API Docs', href: 'https://api.adsp-dev.gov.ab.ca' },
      { label: 'Form Admin', href: 'https://form-admin.adsp-dev.gov.ab.ca' },
      { label: 'Form Builder', href: 'https://builder-app-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Form App', href: 'https://form.adsp-dev.gov.ab.ca' },
      { label: 'Form Management', href: 'https://form-management-app-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Chat', href: 'https://chat.adsp-dev.gov.ab.ca' },
      { label: 'Task', href: 'https://task.adsp-dev.gov.ab.ca' },
      { label: 'Subscriptions', href: 'https://subscription.adsp-dev.gov.ab.ca' },
      { label: 'Status', href: 'https://status.adsp-dev.gov.ab.ca' },
      { label: 'Sandbox', href: 'https://sandbox-app-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Project Planner', href: 'https://project-planner-app-adsp-dev.apps.aro-01.int.gov.ab.ca/' },
      { label: 'Dashboard Metrics', href: 'https://dashboard-metrics-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      {
        label: 'Minor Collision Reporting',
        href: 'https://minor-collision-reporting-adsp-dev.apps.aro-01.int.gov.ab.ca',
      },
      { label: 'Unified Workspace', href: 'https://unified-workspace-app-adsp-dev.apps.aro-01.int.gov.ab.ca' },
    ],
  },
  {
    id: 'apps-uat',
    label: 'Apps — UAT',
    icon: '🖥️',
    links: [
      { label: 'Tenant Management', href: 'https://adsp-uat.alberta.ca' },
      { label: 'API Docs', href: 'https://api.adsp-uat.alberta.ca' },
      { label: 'Form Admin', href: 'https://form-admin.adsp-uat.alberta.ca' },
      { label: 'Form Builder', href: 'https://builder-app-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Form App', href: 'https://form.adsp-uat.alberta.ca' },
      { label: 'Form Management', href: 'https://form-management-app-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Chat', href: 'https://chat.adsp-uat.alberta.ca' },
      { label: 'Task', href: 'https://task.adsp-uat.alberta.ca' },
      { label: 'Subscriptions', href: 'https://subscription.adsp-uat.alberta.ca' },
      { label: 'Status', href: 'https://status.adsp-uat.alberta.ca' },
      { label: 'Sandbox', href: 'https://sandbox-app-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Project Planner', href: 'https://project-planner-app-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Dashboard Metrics', href: 'https://dashboard-metrics-adsp-uat.apps.aro-01.int.gov.ab.ca' },
    ],
  },
  {
    id: 'infra',
    label: 'Infrastructure',
    icon: '🔧',
    links: [
      { label: 'Grafana (DEV)', href: 'https://grafana-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Grafana (UAT)', href: 'https://grafana-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Keycloak Admin (DEV)', href: 'https://access.adsp-dev.gov.ab.ca/auth/admin' },
      { label: 'Keycloak Admin (UAT)', href: 'https://access-uat.alberta.ca/auth/admin' },
      { label: 'RabbitMQ (DEV)', href: 'https://event-service-rabbitmq-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'RabbitMQ (UAT)', href: 'https://event-service-rabbitmq-adsp-uat.apps.aro-01.int.gov.ab.ca' },
    ],
  },
  {
    id: 'services-dev',
    label: 'Services — DEV',
    icon: '⚡',
    links: [
      { label: 'Access Service', href: 'https://access.adsp-dev.gov.ab.ca' },
      { label: 'Agent Service', href: 'https://agent-service-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Audit Service', href: 'https://audit-service-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Cache Service', href: 'https://cache-service.adsp-dev.gov.ab.ca' },
      { label: 'Calendar Service', href: 'https://calendar-service.adsp-dev.gov.ab.ca' },
      { label: 'Chat Service', href: 'https://chat-service-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Comment Service', href: 'https://comment-service.adsp-dev.gov.ab.ca' },
      { label: 'Configuration Service', href: 'https://configuration-service.adsp-dev.gov.ab.ca' },
      { label: 'Directory Service', href: 'https://directory-service.adsp-dev.gov.ab.ca' },
      { label: 'Event Service', href: 'https://event-service.adsp-dev.gov.ab.ca' },
      { label: 'Export Service', href: 'https://export-service.adsp-dev.gov.ab.ca' },
      { label: 'Feedback Service', href: 'https://feedback-service.adsp-dev.gov.ab.ca' },
      { label: 'File Service', href: 'https://file-service.adsp-dev.gov.ab.ca' },
      { label: 'Form Service', href: 'https://form-service.adsp-dev.gov.ab.ca' },
      { label: 'Notification Service', href: 'https://notification-service.adsp-dev.gov.ab.ca' },
      { label: 'PDF Service', href: 'https://pdf-service.adsp-dev.gov.ab.ca' },
      { label: 'PII Service', href: 'https://pii-service.adsp-dev.gov.ab.ca' },
      { label: 'Project Planner Service', href: 'https://project-planner-service-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Push Service', href: 'https://push-service.adsp-dev.gov.ab.ca' },
      { label: 'Script Service', href: 'https://script-service.adsp-dev.gov.ab.ca' },
      { label: 'Secret Service', href: 'https://secret-service-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'SharePoint Service', href: 'https://sharepoint-service-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Status Service', href: 'https://status-service.adsp-dev.gov.ab.ca' },
      { label: 'Task Service', href: 'https://task-service.adsp-dev.gov.ab.ca' },
      { label: 'Tenant Service', href: 'https://tenant-service.adsp-dev.gov.ab.ca' },
      { label: 'Value Service', href: 'https://value-service.adsp-dev.gov.ab.ca' },
      { label: 'Verify Service', href: 'https://verify-service.adsp-dev.gov.ab.ca' },
      { label: 'Form Gateway', href: 'https://form-gateway-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Tenant Mgmt Gateway', href: 'https://tenant-management-gateway-adsp-dev.apps.aro-01.int.gov.ab.ca' },
      { label: 'Token Handler', href: 'https://token-handler-adsp-dev.apps.aro-01.int.gov.ab.ca' },
    ],
  },
  {
    id: 'services-uat',
    label: 'Services — UAT',
    icon: '⚡',
    links: [
      { label: 'Access Service', href: 'https://access-uat.alberta.ca' },
      { label: 'Agent Service', href: 'https://agent-service-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Audit Service', href: 'https://audit-service-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Cache Service', href: 'https://cache-service.adsp-uat.alberta.ca' },
      { label: 'Calendar Service', href: 'https://calendar-service.adsp-uat.alberta.ca' },
      { label: 'Chat Service', href: 'https://chat-service-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Comment Service', href: 'https://comment-service.adsp-uat.alberta.ca' },
      { label: 'Configuration Service', href: 'https://configuration-service.adsp-uat.alberta.ca' },
      { label: 'Directory Service', href: 'https://directory-service.adsp-uat.alberta.ca' },
      { label: 'Event Service', href: 'https://event-service.adsp-uat.alberta.ca' },
      { label: 'Export Service', href: 'https://export-service.adsp-uat.alberta.ca' },
      { label: 'Feedback Service', href: 'https://feedback-service.adsp-uat.alberta.ca' },
      { label: 'File Service', href: 'https://file-service.adsp-uat.alberta.ca' },
      { label: 'Form Service', href: 'https://form-service.adsp-uat.alberta.ca' },
      { label: 'Notification Service', href: 'https://notification-service.adsp-uat.alberta.ca' },
      { label: 'PDF Service', href: 'https://pdf-service.adsp-uat.alberta.ca' },
      { label: 'PII Service', href: 'https://pii-service.adsp-uat.alberta.ca' },
      { label: 'Project Planner Service', href: 'https://project-planner-service-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Push Service', href: 'https://push-service.adsp-uat.alberta.ca' },
      { label: 'Script Service', href: 'https://script-service.adsp-uat.alberta.ca' },
      { label: 'Secret Service', href: 'https://secret-service-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'SharePoint Service', href: 'https://sharepoint-service-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Status Service', href: 'https://status-service.adsp-uat.alberta.ca' },
      { label: 'Task Service', href: 'https://task-service.adsp-uat.alberta.ca' },
      { label: 'Tenant Service', href: 'https://tenant-service.adsp-uat.alberta.ca' },
      { label: 'Value Service', href: 'https://value-service.adsp-uat.alberta.ca' },
      { label: 'Verify Service', href: 'https://verify-service.adsp-uat.alberta.ca' },
      { label: 'Form Gateway', href: 'https://form-gateway-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Tenant Mgmt Gateway', href: 'https://tenant-management-gateway-adsp-uat.apps.aro-01.int.gov.ab.ca' },
      { label: 'Token Handler', href: 'https://token-handler-adsp-uat.apps.aro-01.int.gov.ab.ca' },
    ],
  },
  {
    id: 'docs',
    label: 'Documentation',
    icon: '📚',
    links: [
      { label: 'ADSP Developer Docs', href: 'https://govalta.github.io/adsp-monorepo' },
      { label: 'Deployment Guide', href: 'https://govalta.github.io/adsp-monorepo/platform/deployment.html' },
      { label: 'Architecture Docs', href: 'https://govalta.github.io/adsp-monorepo/platform/' },
      { label: 'API Reference (DEV)', href: 'https://api.adsp-dev.gov.ab.ca' },
      { label: 'API Reference (UAT)', href: 'https://api.adsp-uat.alberta.ca' },
    ],
  },
  {
    id: 'support',
    label: 'Support',
    icon: '🆘',
    links: [{ label: 'Support Request', href: 'https://bernie.gov.ab.ca' }],
  },
];

async function doLogout() {
  try {
    const res = await fetch('/api/auth/logout', { method: 'POST' });
    const data = await res.json();
    window.location.href = data.realmLogoutUrl ?? '/';
  } catch {
    window.location.href = '/';
  }
}

function getActiveHash(): string {
  return window.location.hash.replace('#', '') || 'overview';
}

export function OperatorShell({ session }: OperatorShellProps) {
  const [activeView, setActiveView] = useState(getActiveHash);

  useEffect(() => {
    const onHashChange = () => setActiveView(getActiveHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = (hash: string) => {
    window.location.hash = hash;
    setActiveView(hash);
  };

  const isOperator =
    session.platformRole === 'admin' ||
    session.platformRole === 'operator' ||
    (session.platformRoles?.includes('platform:operator') ?? false);

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const toggleGroup = (id: string) => setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));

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
      case 'notifications':
        return <NotificationsView session={session} />;
      case 'forms':
        return <FormAdmin session={session} />;
      case 'events':
        return <EventLogs />;
      case 'audit':
        return <AuditLog session={session} />;
      case 'reports':
        return <Reports session={session} />;
      case 'feedback':
        return <Feedback />;
      case 'announcements':
        return <Announcements session={session} />;
      case 'platform':
        return <PlatformAdmin session={session} />;
      default:
        return <Overview session={session} />;
    }
  };

  const userInitial = (session.user?.name ?? session.user?.email ?? 'U').charAt(0).toUpperCase();

  return (
    <>
      <style>{`
        html, body { margin: 0; padding: 0; }
        .uw-nav-item {
          display: flex; align-items: center; gap: 10px; padding: 9px 10px;
          border-radius: 4px; cursor: pointer; transition: all .12s;
          color: #4d4d4d; font-weight: 500; font-size: 13.5px;
          border: none; background: none; width: 100%; text-align: left;
          font-family: inherit;
        }
        .uw-nav-item:hover { background: #f2f0f0; color: #333333; }
        .uw-nav-item.active { background: #e0f1ff; color: #006dcc; font-weight: 600; }
        .uw-quick-link {
          display: flex; align-items: center; gap: 8px; padding: 7px 10px;
          border-radius: 4px; cursor: pointer; color: #6f6f6f; font-size: 12.5px;
          text-decoration: none; border: none; background: none; width: 100%;
          text-align: left; transition: all .12s; font-family: inherit;
        }
        .uw-quick-link:hover { background: #f2f0f0; color: #006dcc; }
        .uw-topbar-btn {
          width: 36px; height: 36px; border-radius: 4px; border: none;
          background: transparent; color: #4d4d4d; cursor: pointer;
          display: flex; align-items: center; justify-content: center;
          font-size: 16px; transition: background .15s;
        }
        .uw-topbar-btn:hover { background: #f2f0f0; }
        .uw-group-btn {
          display: flex; align-items: center; gap: 6px; padding: 6px 10px;
          border-radius: 4px; cursor: pointer; color: #6f6f6f; font-size: 11px;
          font-weight: 700; text-transform: uppercase; letter-spacing: .06em;
          border: none; background: none; width: 100%;
          text-align: left; transition: all .12s; font-family: inherit;
        }
        .uw-group-btn:hover { background: #f2f0f0; }
        .uw-sub-link {
          display: flex; align-items: center; gap: 6px; padding: 5px 8px 5px 18px;
          border-radius: 4px; color: #6f6f6f; font-size: 11.5px;
          text-decoration: none; transition: all .12s;
        }
        .uw-sub-link:hover { background: #f2f0f0; color: #006dcc; }
        .uw-signout-btn {
          display: flex; align-items: center; gap: 5px; padding: 6px 12px;
          background: transparent; border-radius: 4px; color: #4d4d4d;
          font-size: 12px; font-weight: 500; transition: all .15s;
          white-space: nowrap; border: 1px solid #cdcdcd; cursor: pointer; font-family: inherit; margin-left: 4px;
        }
        .uw-signout-btn:hover { background: #f2f0f0; border-color: #9f9f9f; color: #333; }
      `}</style>

      {/* ── Top bar ─────────────────────────────────────────── */}
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          height: '64px',
          background: '#ffffff',
          borderBottom: '1px solid #cdcdcd',
          display: 'flex',
          alignItems: 'center',
          padding: '0 20px',
          zIndex: 200,
          gap: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1 }}>
          <img
            src="data:image/svg+xml;base64,PHN2ZyB3aWR0aD0nMTE4JyBoZWlnaHQ9JzMyJyB2aWV3Qm94PScwIDAgMTU1IDQyJyBmaWxsPSdub25lJyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnPjxnIGNsaXAtcGF0aD0ndXJsKCNjbGlwMF83NF80ODkwKSc+PHBhdGggZD0nTTE1NSAyMUgxNDAuNlYzNS40MDA0SDE1NVYyMVonIGZpbGw9JyMwMEI2RUQnLz48cGF0aCBkPSdNNjUuNTUzOSAzMy4yMTFDNjQuMTE2IDMzLjM0OSA2Mi42MTQ3IDMzLjQ4ODIgNjEuMDM2NiAzMy41NTY2QzYxLjYxMDYgMjkuMjAwNSA2My45NzU4IDIzLjE4ODMgNjYuOTE1IDI0LjE0ODRDNjguNjM1NyAyNC43MDE2IDY3LjcwMzUgMjkuODE5NyA2NS41NTI3IDMzLjIwODZMNjUuNTUzOSAzMy4yMTFaTTYxLjg5NTcgMzYuMTgyM0M2MS40NjgzIDM2LjI1MTQgNjEuMDMyNiAzNi4yNTE0IDYwLjYwNTMgMzYuMTgyM0M2MC43MTY1IDM2LjEwNDcgNjAuODA3MyAzNi4wMDEzIDYwLjg2OTkgMzUuODgxQzYwLjkzMjUgMzUuNzYwNiA2MC45NjUgMzUuNjI2OCA2MC45NjQ3IDM1LjQ5MTFWMzQuOTM3OEM2MS43NTMxIDM0LjkzNzggNjIuOTcxNyAzNC43OTk4IDY0LjQ3NzkgMzQuNjYwNkM2My44MTU0IDM1LjQ0NzEgNjIuOTAzOCAzNS45ODM5IDYxLjg5NTcgMzYuMTgyM1pNNzkuODE5OCAyNS44MTE2QzgxLjY4NDIgMjQuMTQ4NCA4Mi42MTY0IDI0LjI5IDgyLjgyNzMgMjQuNzA1MkM4My4zMjk0IDI1LjY3MzYgODEuMTc4NiAyOS4wNjI1IDc2Ljk0ODkgMzAuOTI5N0M3Ny4zODQ1IDI4Ljk3OTYgNzguMzgxNCAyNy4yMDAyIDc5LjgxNjIgMjUuODExNkg3OS44MTk4Wk0xNDkgMjcuNDcxMkMxNDguNzg0IDI0LjA4MjQgMTQ1LjcwMiAyMy41MjkxIDE0NS4yNzIgMjQuNDk3NkMxNDUuMTI4IDI0Ljg0MzIgMTQ2LjQxOSAyNC43MDUyIDE0Ni40MTkgMjcuMTI1NkMxNDYuNDE5IDMxLjA2NzcgMTQyLjI2MSAzNi4yNTQzIDEzNi45NTMgMzYuMjU0M0MxMzUuMTExIDM2LjM2NTYgMTMzLjI5OCAzNS43NTc3IDEzMS44OTQgMzQuNTU4M0MxMzAuNDkgMzMuMzU4OSAxMjkuNjA1IDMxLjY2MTMgMTI5LjQyNSAyOS44MjIxQzEyOS4yMDkgMjguMzcwMSAxMjkuNTY4IDI2LjM2MzYgMTI2Ljk4OCAyNi42NDA4QzEyNS4xOSAyNi44NDg0IDEyMy42MTggMzAuMTY3NyAxMjEuMzI0IDMzLjAwMUMxMTkuMzg3IDM1LjQyMTUgMTE4LjUyNyAzNS4yMTM5IDExOC45NTcgMzMuMTM5QzExOS41MzEgMzAuNTEwOSAxMjEuNzU0IDI0LjQyNTYgMTI0LjMzNSAyNC4wMTA0QzEyNS41NTMgMjMuODAyNyAxMjUuOTgzIDI1LjgxMDQgMTI2LjQ5MSAyNC41NjM2QzEyNi42NzQgMjQuMTI0NiAxMjYuNzQ2IDIzLjY0NzUgMTI2LjcwMSAyMy4xNzQyQzEyNi42NTUgMjIuNzAwOSAxMjYuNDk1IDIyLjI0NiAxMjYuMjMzIDIxLjg0OTdDMTI1Ljk3IDIxLjQ1MzMgMTI1LjYxNSAyMS4xMjc2IDEyNS4xOTcgMjAuOTAxMkMxMjQuNzggMjAuNjc0OSAxMjQuMzEzIDIwLjU1NDkgMTIzLjgzOSAyMC41NTE5QzEyMS45NzQgMjAuNTUxOSAxMTkuNzUxIDIyLjQ4ODcgMTE3Ljg4OCAyNC42MzJDMTE2LjMxMSAyNi41Njg4IDEwOC4yMDkgMzguMDQ4MyAxMDQuNzY4IDM1LjU1OTVDMTAzLjE5MSAzNC4zODM0IDEwMy4zMyAyOS42NzkzIDEwNC4zMzggMjQuMTQ4NEMxMDUuNzk0IDIzLjUxNjggMTA3LjM2MSAyMy4xNzk1IDEwOC45NDggMjMuMTU1OUMxMTAuNTM2IDIzLjEzMjIgMTEyLjExMiAyMy40MjI2IDExMy41ODcgMjQuMDEwNEMxMTQuNTE5IDI0LjQyNTYgMTE0LjY2NSAyNC4zNTYgMTE0LjIzMyAyMy4zODc1QzExMy42NTkgMjEuOTM1NSAxMTAuNDMzIDE5LjY1MyAxMDUuMzQzIDIwLjY4OTlDMTA1LjE5OSAyMC42ODk5IDEwNS4xMjcgMjAuNzU5NSAxMDQuOTg0IDIwLjc1OTVDMTA1LjQxNCAxOC45NTk0IDEwNS44NDQgMTcuMDk0NiAxMDYuNDIxIDE1LjI5NTdDMTA2LjkyMyAxMy42MzYxIDEwOC4yODYgMTAuODAwNCAxMDQuNjI0IDEwLjMxNjhDMTAzLjQ3NyAxMC4xMDkyIDEwMy45NzkgMTAuNjYyNCAxMDMuNTQ2IDEyLjE4NEMxMDIuODI3IDE0Ljk1MDEgMTAxLjk2OSAxOC41NDQyIDEwMS4zMjMgMjIuMjExNUM5OC4wMDAyIDI0LjEwNjQgOTUuMjg4NSAyNi45MTQzIDkzLjUwODIgMzAuMzAzM0M5My45MjIyIDI4LjczNDkgOTQuMjMzNiAyNy4xNDEgOTQuNDQwNCAyNS41MzJDOTQuNDgwNiAyNS4xMzQzIDk0LjM3MDQgMjQuNzM1OSA5NC4xMzE0IDI0LjQxNTdDOTMuODkyNCAyNC4wOTU1IDkzLjU0MjIgMjMuODc2OCA5My4xNDk5IDIzLjgwMjdDOTIuMzYxNSAyMy41OTUxIDkxLjM1MjYgMjMuOTQwOCA5MC40MjUyIDI1LjI1NDhDODguMjAyNSAyOC4yOTgxIDg1LjQwNzEgMzMuMDY5NCA4MS4xMDU1IDM1LjA3NDdDNzguMDIyNSAzNi41MjY3IDc2LjY2MDEgMzUuMDc0NyA3Ni41ODk0IDMyLjc5NDZDNzcuMTI4OSAzMi42NTI1IDc3LjY1NjIgMzIuNDY3NSA3OC4xNjYzIDMyLjI0MTRDODMuNzU4MyAyOS44OTA1IDg1LjYyMjggMjYuMjk0IDg0LjI2MDQgMjQuMDgxMkM4Mi44OTggMjIuMDA2MyA3OS4wOTg1IDIyLjYyOTEgNzYuMDE1NSAyNS43NDA4Qzc0LjM5MTMgMjcuNTM4NCA3My40MDc5IDI5LjgyNDUgNzMuMjE4OCAzMi4yNDE0QzcxLjkyODQgMzIuNTE4NiA3MC40OTQxIDMyLjcyMTQgNjguODQ1NCAzMi45MzI2QzcxLjQyNjMgMjguODUyNSA3MS4yMTE4IDIzLjMxOTEgNjcuNDA3NSAyMi4zNTE5QzYyLjk2MjEgMjEuMjQ1NSA2MC43Mzk1IDI1LjM5NTIgNTkuODA4NCAyOC44NTI1QzYwLjE2NzkgMjQuOTggNjAuNzQwNyAyMS4xMDYzIDYxLjQ1NzIgMTcuMzAzNEM2MS44MTY3IDE1LjY0MzcgNjIuOTYyMSAxMi44MDggNTkuMzAwNCAxMi4zMjQ0QzU4LjE1MzcgMTIuMTE2OCA1OC4yOTYzIDEyLjY3IDU4LjM2ODIgMTQuMTkxN0M1OC41MTIgMTYuMjY2NSA1Ni4xNDU1IDI4LjY0NjEgNTcuMzY0MSAzNC4wNDAyQzU1Ljc4NzIgMzQuNTIwMiA1NS4xNDE0IDM1LjY5OTkgNTcuMTQ4NCAzNi44NzU5QzU4LjM2MjUgMzcuMzgxNiA1OS42NzMgMzcuNjEyOCA2MC45ODY1IDM3LjU1MzFDNjIuMyAzNy40OTMzIDYzLjU4NDIgMzcuMTQ0MSA2NC43NDc1IDM2LjUzMDNDNjUuODI4OSAzNi4wMDE2IDY2LjgwMTYgMzUuMjc0MiA2Ny42MTQ4IDM0LjM4NThDNjkuNDc5MiAzNC4xNzgyIDcxLjQxNDMgMzMuODMyNiA3My4yMDY5IDMzLjU1NTRDNzMuNDkzMiAzNS45NzU5IDc1LjE0MzIgMzcuNzczNSA3OC44NzA4IDM3LjQyNzlDODQuMTc2NSAzNi45NDc5IDg4LjkwODMgMzAuNjUwMSA5MC43MDA4IDI3LjYwOEM5MC4zNDEzIDMwLjg1ODkgODguMTkxNyAzNy45ODExIDkxLjkxOTQgMzcuNjM1NUM5My4zNTcyIDM3LjQ5NzUgOTIuNzc5NyAzNy4yODk5IDkyLjg1MTYgMzYuMDQ1NUM5My4yMTEgMzEuNzU3OCA5Ni44NjY4IDI4LjA5MjkgMTAwLjUyIDI1Ljg3ODhDOTkuODc0MyAzMS4xMzQ5IDEwMC4wOSAzNS44MzkxIDEwMi41OTkgMzcuMjg5OUMxMDcuMTg3IDQwLjA1NiAxMTMuNTY5IDMyLjc5NDYgMTE3LjE1MyAyOC4zNjg5QzExNS4zNTUgMzIuMzExIDExNC4zNTYgMzcuMjg5OSAxMTcuMDA5IDM4LjA1MDdDMTIwLjE2NCAzOC45NDk2IDEyMi42NzMgMzMuODMyNiAxMjUuNjEyIDI5Ljk1ODlDMTI1Ljk3MSAzMi43MjUgMTI3LjkwNyAzNy41NjU5IDEzNS42NDkgMzcuNTY1OUMxNDMuOTY2IDM3LjQ5NjMgMTQ5LjIgMzIuNjU1NCAxNDguOTg0IDI3LjQ2ODhMMTQ5IDI3LjQ3MTJaTTM2LjcxMTcgMzYuMTA5MUMzMy45MTczIDM1LjEyOTkgMzEuMTg3NSAzMy45NzQ3IDI4LjUzODcgMzIuNjUwNkMzMC45MzkgMzEuODAzNCAzMy4yODU0IDMwLjgxMDMgMzUuNTY1IDI5LjY3NjlDMzUuODEzOCAzMS44NDI3IDM2LjE5NjggMzMuOTkwOSAzNi43MTE3IDM2LjEwOTFaTTU3Ljg4MTcgMzkuOTg4OEM1Ny44MDk4IDM5Ljc4MTIgNTcuMjM1OSA0MC4wNTg0IDU2LjczNSAzOS45ODg4QzU1LjIyODkgMzkuNzgxMiA1My4yMjE5IDM3Ljc3NTkgNTIuNjQ3OSAzNC41MjVDNTEuNTY5NSAyOC42NDQ5IDUyLjIxNzggMjIuODM3OSA1NC4wMTAzIDE0LjE5MjlDNTQuMzY5OCAxMi41MzMyIDU1LjUxNjQgOS42OTc1NiA1MS44NTM1IDkuMTQ0MzVDNTAuNzA2OCA5LjAwNjM0IDUxLjI3OTYgOS41NTk1NiA1MC45OTMyIDExLjAxMTZDNDkuNTU1MyAxNy40NDM4IDQ0LjExMDYgMjIuMDc3MSAzOC42NjI0IDI1LjE4ODhDMzguMDg4NCAxNy44NTc4IDM4LjMwMjkgOS42Mjc5NiAzOS43NDA4IDQuNjQ5MDNDNDAuOTYyOSAwLjQzMDkxMiA0Mi4zOTYgMS4xOTE3MyA0MC42MDM1IDAuMjkyOTA4QzM4LjgxMDkgLTAuNjA1OTE2IDM2LjczMiAwLjU2ODkxNiAzNS4wODMzIDMuNzQ3OEMzMy40MzQ2IDYuOTI2NjkgMjUuOTEyMiAyNC4wMTQgMTMuODYyOSAzNS41NjMxQzcuNjk5MzEgNDEuNDQwOCAyLjEwNDg1IDM4LjM5ODcgMS4wMjg4NiAzNy40OTk5QzAuMDk2NjQ3NiAzNi43MzkxIC0wLjE4OTcyNSAzNy45MTUxIDAuODg1MDcyIDM5LjA5QzUuODMyNSA0NC4zNDYxIDEzLjE0NTIgNDEuMzcgMTUuNzk2OCAzOC44MTI4QzIzLjEwNTkgMzEuNzU5IDMxLjY0MDggMTYuNTQzOCAzNS4wODgxIDEwLjExMjhDMzQuNjgxNiAxNS43MzUgMzQuNzc3NSAyMS4zODI0IDM1LjM3NDUgMjYuOTg3NkMzMi42MDM1IDI4LjI5NDEgMjkuNzI1MSAyOS4zNTg1IDI2Ljc3MTMgMzAuMTY4OUMyNS4wNTA3IDMwLjU4NDEgMjMuOTc0NyAzMS4yNzUzIDIzLjk3NDcgMzIuMDM2MkMyMy45NzQ3IDMyLjc5NyAyNS4xMjEzIDMzLjU1NzggMjYuNzcxMyAzNC4zMTYyQzI5LjcxMDUgMzUuNjk5OSAzOC4zODU2IDM5LjU3MjQgNDAuNDY0NSA0MC44MTY4QzQyLjI2MTggNDEuODUzNiA0My4xODkyIDQxLjAyNDQgNDMuNjkxMyAzOS45MThDNDQuNDEwMiAzOC40NjU5IDQyLjQ3MjcgMzcuNjM3OSA0MC42MDgzIDM3LjE1MTlDMzkuNzg2OSAzNC4xMTQ0IDM5LjIxMTUgMzEuMDE1NCAzOC44ODc2IDI3Ljg4NTNDNDMuMjYxMSAyNS4yNTcyIDQ3LjYzNDYgMjEuNzk5OSA1MC4wNzE4IDE3LjQ0NUM0OS40MjcxIDIxLjA0NTEgNDcuODQ5MSAzMy40MjEgNTEuODY5MSAzOC42MDc2QzUyLjQyNDkgMzkuMzIzNCA1My4xNDIyIDM5Ljg5NzEgNTMuOTYyMiA0MC4yODE1QzU0Ljc4MjIgNDAuNjY2IDU1LjY4MTYgNDAuODUwMiA1Ni41ODY0IDQwLjgxOTJDNTcuNTkwNSA0MC43NDk2IDU4LjAyNDMgNDAuMTI4IDU3Ljg3NjkgMzkuOTg4OCcgZmlsbD0nIzU0NTg2MCcvPjwvZz48ZGVmcz48Y2xpcFBhdGggaWQ9J2NsaXAwXzc0XzQ4OTAnPjxyZWN0IHdpZHRoPScxNTQuODA0JyBoZWlnaHQ9JzQyJyBmaWxsPSd3aGl0ZScgdHJhbnNmb3JtPSd0cmFuc2xhdGUoMC4xOTU4MDEpJy8+PC9jbGlwUGF0aD48L2RlZnM+PC9zdmc+"
            height="28"
            alt="Alberta Government"
            style={{ flexShrink: 0 }}
          />
          <div style={{ width: '1px', height: '32px', background: '#cdcdcd', flexShrink: 0 }} />
          <div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: '#333333', lineHeight: 1.2 }}>
              ADSP Unified Workspace
            </div>
            <div
              style={{
                fontSize: '10px',
                color: '#6f6f6f',
                letterSpacing: '.06em',
                textTransform: 'uppercase',
              }}
            >
              Alberta Digital Service Platform
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button className="uw-topbar-btn" onClick={() => navigate('announcements')} title="Announcements">
            📢
          </button>
          <button className="uw-topbar-btn" onClick={() => navigate('notifications')} title="Notifications">
            🔔
          </button>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '4px 10px 4px 4px',
              background: '#f2f0f0',
              borderRadius: '20px',
            }}
          >
            <div
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '50%',
                background: '#006dcc',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '11px',
                fontWeight: 700,
                color: '#fff',
                flexShrink: 0,
              }}
            >
              {userInitial}
            </div>
            <span
              style={{
                fontSize: '13px',
                color: '#333333',
                fontWeight: 500,
                maxWidth: '160px',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {session.user?.name ?? session.user?.email ?? 'User'}
            </span>
            {session.platformRole && session.platformRole !== 'none' && (
              <span
                style={{
                  fontSize: '9px',
                  background: session.platformRole === 'admin' ? '#e0f1ff' : '#FFF8E1',
                  color: session.platformRole === 'admin' ? '#006dcc' : '#8B6914',
                  padding: '1px 6px',
                  borderRadius: '10px',
                  letterSpacing: '.04em',
                  textTransform: 'uppercase',
                  whiteSpace: 'nowrap',
                  fontWeight: 600,
                }}
              >
                {session.platformRole === 'admin' ? 'Platform Admin' : 'Platform Operator'}
              </span>
            )}
          </div>
          <button className="uw-signout-btn" onClick={doLogout} title="Sign out">
            <span style={{ fontSize: '14px' }}>⏏</span> Sign out
          </button>
        </div>
      </div>

      {/* ── Sidebar ─────────────────────────────────────────── */}
      <div
        style={{
          position: 'fixed',
          top: '64px',
          left: 0,
          bottom: 0,
          width: '228px',
          background: '#fff',
          borderRight: '1px solid #cdcdcd',
          overflowY: 'auto',
          zIndex: 100,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* NAVIGATION section */}
        <div style={{ padding: '16px 12px 8px' }}>
          <div
            style={{
              fontSize: '10px',
              fontWeight: 700,
              letterSpacing: '.08em',
              textTransform: 'uppercase',
              color: '#6f6f6f',
              padding: '0 8px',
              marginBottom: '4px',
            }}
          >
            Navigation
          </div>
          {NAV_ITEMS.filter((i) => i.section === 'NAVIGATION').map((item) => (
            <button
              key={item.hash}
              className={`uw-nav-item${activeView === item.hash ? ' active' : ''}`}
              onClick={() => navigate(item.hash)}
            >
              <span style={{ fontSize: '15px', width: '22px', textAlign: 'center', flexShrink: 0 }}>{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>

        {/* ADMIN section */}
        {isOperator && (
          <>
            <div style={{ height: '1px', background: '#cdcdcd', margin: '4px 12px' }} />
            <div style={{ padding: '8px 12px' }}>
              <div
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  letterSpacing: '.08em',
                  textTransform: 'uppercase',
                  color: '#6f6f6f',
                  padding: '0 8px',
                  marginBottom: '4px',
                }}
              >
                Admin
              </div>
              {NAV_ITEMS.filter((i) => i.section === 'ADMIN').map((item) => (
                <button
                  key={item.hash}
                  className={`uw-nav-item${activeView === item.hash ? ' active' : ''}`}
                  onClick={() => navigate(item.hash)}
                >
                  <span style={{ fontSize: '15px', width: '22px', textAlign: 'center', flexShrink: 0 }}>
                    {item.icon}
                  </span>
                  {item.label}
                </button>
              ))}
            </div>
          </>
        )}

        {/* Quick Links */}
        <div style={{ height: '1px', background: '#cdcdcd', margin: '4px 12px' }} />
        <div style={{ padding: '8px 12px' }}>
          <div
            style={{
              fontSize: '10px',
              fontWeight: 700,
              letterSpacing: '.08em',
              textTransform: 'uppercase',
              color: '#6f6f6f',
              padding: '0 8px',
              marginBottom: '4px',
            }}
          >
            Quick Links
          </div>
          {QUICK_LINK_GROUPS.map((group) => {
            const isOpen = !!expandedGroups[group.id];
            return (
              <div key={group.id}>
                <button className="uw-group-btn" onClick={() => toggleGroup(group.id)}>
                  <span style={{ fontSize: '13px', width: '20px', textAlign: 'center', flexShrink: 0 }}>
                    {group.icon}
                  </span>
                  <span style={{ flex: 1 }}>{group.label}</span>
                  <span
                    style={{
                      fontSize: '10px',
                      background: '#f2f0f0',
                      color: '#6f6f6f',
                      padding: '1px 5px',
                      borderRadius: '10px',
                    }}
                  >
                    {group.links.length}
                  </span>
                  <span style={{ fontSize: '9px', color: '#6f6f6f', marginLeft: '3px' }}>{isOpen ? '▾' : '▸'}</span>
                </button>
                {isOpen && (
                  <div>
                    {group.links.map((link) => (
                      <a
                        key={link.label}
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="uw-sub-link"
                      >
                        <span style={{ flex: 1 }}>{link.label}</span>
                        <span style={{ fontSize: '10px', color: '#6f6f6f' }}>↗</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div
          style={{
            marginTop: 'auto',
            padding: '12px',
            borderTop: '1px solid #cdcdcd',
            fontSize: '11px',
            color: '#6f6f6f',
          }}
        >
          <div style={{ marginBottom: '6px' }}>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                background: '#EDF7EF',
                color: '#2D7738',
                padding: '3px 10px',
                borderRadius: '10px',
                fontSize: '11px',
                fontWeight: 600,
              }}
            >
              <span style={{ fontSize: '8px' }}>●</span>
              <span>adsp-dev</span>
              <span style={{ color: '#2D7738', opacity: 0.5 }}>·</span>
              <span>
                {!session.platformRole || session.platformRole === 'none'
                  ? 'User'
                  : session.platformRole === 'admin'
                    ? 'Platform Admin'
                    : 'Platform Operator'}
              </span>
            </div>
          </div>
          <div style={{ marginBottom: '6px' }}>adsp.alberta.ca</div>
          <a
            href="/logout"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '11px',
              color: '#4d4d4d',
              textDecoration: 'none',
              padding: '5px 2px',
              borderRadius: '4px',
              transition: 'color .12s',
            }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLAnchorElement).style.color = '#d93f21';
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLAnchorElement).style.color = '#4d4d4d';
            }}
          >
            <span>⏏</span> Sign out
          </a>
        </div>
      </div>

      {/* ── Main content ────────────────────────────────────── */}
      <div
        style={{
          marginLeft: '228px',
          marginTop: '64px',
          minHeight: 'calc(100vh - 64px)',
          background: '#f8f8f8',
          padding: '24px',
          boxSizing: 'border-box' as const,
        }}
      >
        {renderView()}
      </div>
    </>
  );
}
