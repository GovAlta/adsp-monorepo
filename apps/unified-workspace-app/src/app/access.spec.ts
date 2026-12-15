import { isPlatformAdmin, isPlatformUser } from './access';
import type { SessionResponse } from './types';

const session: SessionResponse = {
  authenticated: true,
  platformRoles: [],
  tenants: [],
  shell: 'authenticated',
};

describe('isPlatformUser', () => {
  test.each(['admin', 'operator'] as const)('is true for a platform %s', (platformRole) => {
    expect(isPlatformUser({ ...session, platformRole })).toBe(true);
  });

  test('is false without a platform role', () => {
    expect(isPlatformUser({ ...session, platformRole: 'none' })).toBe(false);
  });

  test('is false when the role is missing', () => {
    expect(isPlatformUser(session)).toBe(false);
  });
});

describe('isPlatformAdmin', () => {
  test('is true for a platform admin only', () => {
    expect(isPlatformAdmin({ ...session, platformRole: 'admin' })).toBe(true);
    expect(isPlatformAdmin({ ...session, platformRole: 'operator' })).toBe(false);
    expect(isPlatformAdmin({ ...session, platformRole: 'none' })).toBe(false);
    expect(isPlatformAdmin(session)).toBe(false);
  });
});
