import type { GoabIconType } from '@abgov/ui-components-common';
import { isPlatformAdmin, isPlatformUser } from '../access';
import type { SessionResponse } from '../types';

export type SectionAccess = 'user' | 'platform' | 'admin';
export type SectionGroupId = 'workspace' | 'operations' | 'admin';

export interface WorkspaceSection {
  hash: string;
  label: string;
  icon: GoabIconType;
  group: SectionGroupId;
  access: SectionAccess;
}

export const SECTION_GROUPS: Array<{ id: SectionGroupId; label?: string }> = [
  { id: 'workspace' },
  { id: 'operations', label: 'Operations' },
  { id: 'admin', label: 'Admin' },
];

export const WORKSPACE_SECTIONS: WorkspaceSection[] = [
  { hash: 'overview', label: 'Overview', icon: 'grid', group: 'workspace', access: 'user' },
  { hash: 'tenants', label: 'My Tenants', icon: 'business', group: 'workspace', access: 'user' },
  { hash: 'services', label: 'Services', icon: 'settings', group: 'workspace', access: 'user' },
  { hash: 'announcements', label: 'Announcements', icon: 'megaphone', group: 'workspace', access: 'user' },
  { hash: 'subscriptions', label: 'Subscriptions', icon: 'notifications', group: 'operations', access: 'user' },
  { hash: 'forms', label: 'Form Statistics', icon: 'document-text', group: 'operations', access: 'platform' },
  { hash: 'adoption', label: 'Service Adoption', icon: 'analytics', group: 'operations', access: 'platform' },
  { hash: 'events', label: 'Event Logs', icon: 'pulse', group: 'operations', access: 'platform' },
  { hash: 'audit', label: 'Audit Log', icon: 'clipboard', group: 'operations', access: 'platform' },
  { hash: 'reports', label: 'Reports', icon: 'bar-chart', group: 'operations', access: 'platform' },
  { hash: 'feedback', label: 'Feedback', icon: 'chatbubbles', group: 'operations', access: 'platform' },
  { hash: 'platform', label: 'Platform Admin', icon: 'shield-checkmark', group: 'admin', access: 'admin' },
];

export function visibleSections(
  session: SessionResponse,
  sections: WorkspaceSection[] = WORKSPACE_SECTIONS,
): WorkspaceSection[] {
  const isPlatform = isPlatformUser(session);
  const isAdmin = isPlatformAdmin(session);
  return sections
    .filter((section) => section.access === 'user' || (section.access === 'platform' ? isPlatform : isAdmin))
    .map((section) => {
      if (!isPlatform) return section;
      if (section.hash === 'subscriptions') return { ...section, label: 'Subscriptions & Notifications' };
      if (section.hash === 'tenants') return { ...section, label: 'Tenants' };
      return section;
    });
}
