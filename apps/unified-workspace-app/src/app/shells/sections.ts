import type { GoabIconType } from '@abgov/ui-components-common';

export interface WorkspaceSection {
  hash: string;
  label: string;
  icon: GoabIconType;
}

export const AUTHENTICATED_SECTIONS: WorkspaceSection[] = [
  { hash: 'overview', label: 'Overview', icon: 'grid' },
  { hash: 'tenants', label: 'My Tenants', icon: 'business' },
  { hash: 'services', label: 'Services', icon: 'settings' },
  { hash: 'announcements', label: 'Announcements', icon: 'megaphone' },
];
