import type { ReactNode } from 'react';
import { TenantConnectionsNotice } from '../components/TenantConnectionsNotice';
import { TenantConnectionsGate, TenantConnectionsProvider } from '../TenantConnectionsContext';
import type { SessionResponse } from '../types';
import { useApi } from '../useApi';
import { Announcements } from '../views/Announcements';
import { AuditLog } from '../views/AuditLog';
import { Catalogue } from '../views/Catalogue';
import { EventLogs } from '../views/EventLogs';
import { Feedback } from '../views/Feedback';
import { FormAdmin } from '../views/FormAdmin';
import { MyTenants } from '../views/MyTenants';
import { NotFound } from '../views/NotFound';
import { NotificationsView } from '../views/NotificationsView';
import { Overview } from '../views/Overview';
import { PlatformAdmin } from '../views/PlatformAdmin';
import { Reports } from '../views/Reports';
import { Services } from '../views/Services';
import { Subscriptions } from '../views/Subscriptions';
import { visibleSections } from './sections';
import { useHashNavigation } from './useHashNavigation';
import { useUnreadAnnouncements } from './useUnreadAnnouncements';
import { WorkspaceLayout } from './WorkspaceLayout';

interface AuthenticatedShellProps {
  session: SessionResponse;
}

const VIEWS: Record<string, (session: SessionResponse) => ReactNode> = {
  overview: (session) => <Overview session={session} />,
  tenants: (session) => <MyTenants session={session} />,
  services: () => <Catalogue />,
  adoption: (session) => <Services session={session} />,
  announcements: (session) => <Announcements session={session} />,
  subscriptions: () => <Subscriptions />,
  notifications: (session) => <NotificationsView session={session} />,
  forms: (session) => <FormAdmin session={session} />,
  events: () => <EventLogs />,
  audit: (session) => <AuditLog session={session} />,
  reports: (session) => <Reports session={session} />,
  feedback: () => <Feedback />,
  platform: (session) => <PlatformAdmin session={session} />,
};

export function AuthenticatedShell({ session }: AuthenticatedShellProps) {
  const [activeHash, navigate] = useHashNavigation();
  const unreadAnnouncements = useUnreadAnnouncements(activeHash);
  const tenantsApi = useApi<{ tenants?: Array<{ id: string; roles: string[] | null }> }>('/api/tenants?pageSize=1000');
  const memberTenantIds = tenantsApi.loading
    ? undefined
    : (tenantsApi.data?.tenants ?? []).filter((tenant) => tenant.roles).map(({ id }) => id);
  const sections = visibleSections(session);
  // The hash comes from the URL, so only a visible section with its own view is rendered.
  const view =
    sections.some((section) => section.hash === activeHash) && Object.hasOwn(VIEWS, activeHash)
      ? VIEWS[activeHash]
      : undefined;

  return (
    <TenantConnectionsProvider memberTenantIds={memberTenantIds} cookieCheckUrl={session.cookieCheckUrl}>
      <TenantConnectionsGate>
        <WorkspaceLayout
          session={session}
          sections={sections}
          activeHash={activeHash}
          onNavigate={navigate}
          unreadAnnouncements={unreadAnnouncements}
        >
          <TenantConnectionsNotice />
          {view ? view(session) : <NotFound />}
        </WorkspaceLayout>
      </TenantConnectionsGate>
    </TenantConnectionsProvider>
  );
}
