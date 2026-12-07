import type { SessionResponse } from '../types';
import { Announcements } from '../views/Announcements';
import { MyTenants } from '../views/MyTenants';
import { Overview } from '../views/Overview';
import { Services } from '../views/Services';
import { AUTHENTICATED_SECTIONS } from './sections';
import { useHashNavigation } from './useHashNavigation';
import { useUnreadAnnouncements } from './useUnreadAnnouncements';
import { WorkspaceLayout } from './WorkspaceLayout';

interface AuthenticatedShellProps {
  session: SessionResponse;
}

function renderView(activeHash: string, session: SessionResponse) {
  switch (activeHash) {
    case 'tenants':
      return <MyTenants session={session} />;
    case 'services':
      return <Services />;
    case 'announcements':
      return <Announcements session={session} />;
    default:
      return <Overview session={session} />;
  }
}

export function AuthenticatedShell({ session }: AuthenticatedShellProps) {
  const [activeHash, navigate] = useHashNavigation();
  const unreadAnnouncements = useUnreadAnnouncements(activeHash);

  return (
    <WorkspaceLayout
      session={session}
      sections={AUTHENTICATED_SECTIONS}
      activeHash={activeHash}
      onNavigate={navigate}
      unreadAnnouncements={unreadAnnouncements}
    >
      {renderView(activeHash, session)}
    </WorkspaceLayout>
  );
}
