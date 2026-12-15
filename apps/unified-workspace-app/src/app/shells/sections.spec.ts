import type { SessionResponse } from '../types';
import { visibleSections, WORKSPACE_SECTIONS } from './sections';

const session: SessionResponse = {
  authenticated: true,
  platformRoles: [],
  tenants: [],
  shell: 'authenticated',
  platformRole: 'none',
};

const hashes = (sections: { hash: string }[]) => sections.map((section) => section.hash);

describe('visibleSections', () => {
  test('shows only the workspace sections to a user without a platform role', () => {
    expect(hashes(visibleSections(session))).toEqual([
      'overview',
      'tenants',
      'services',
      'announcements',
      'subscriptions',
    ]);
  });

  test('shows every section to a platform admin', () => {
    expect(hashes(visibleSections({ ...session, platformRole: 'admin' }))).toEqual(hashes(WORKSPACE_SECTIONS));
  });

  test('shows every section except the platform admin page to a platform operator', () => {
    expect(hashes(visibleSections({ ...session, platformRole: 'operator' }))).toEqual(
      hashes(WORKSPACE_SECTIONS).filter((hash) => hash !== 'platform'),
    );
  });

  test('shows the platform admin page to a platform admin only', () => {
    expect(hashes(visibleSections({ ...session, platformRole: 'admin' }))).toContain('platform');
    expect(hashes(visibleSections({ ...session, platformRole: 'operator' }))).not.toContain('platform');
  });

  test('hides the platform admin page from users without a platform role', () => {
    expect(hashes(visibleSections(session))).not.toContain('platform');
  });

  test('hides service adoption from users without a platform role', () => {
    expect(hashes(visibleSections(session))).not.toContain('adoption');
  });

  test('lists service adoption under operations', () => {
    expect(WORKSPACE_SECTIONS.find((section) => section.hash === 'adoption')).toMatchObject({
      group: 'operations',
      access: 'platform',
      label: 'Service Adoption',
    });
  });

  test('lists the service catalogue for everyone', () => {
    expect(WORKSPACE_SECTIONS.find((section) => section.hash === 'services')).toMatchObject({
      access: 'user',
      label: 'Services',
    });
  });

  test('gives every section an access rule and a group', () => {
    expect(WORKSPACE_SECTIONS.every((section) => section.access && section.group)).toBe(true);
  });

  test('uses each hash once', () => {
    expect(new Set(hashes(WORKSPACE_SECTIONS)).size).toBe(WORKSPACE_SECTIONS.length);
  });
});
