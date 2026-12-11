import { removeUnknown, setGroup, togglePermission } from './registrationEdits';

describe('togglePermission', () => {
  it('adds a permission to a role', () => {
    expect(togglePermission({ r: ['a.read'] }, 'r', 'b.read')).toEqual({ r: ['a.read', 'b.read'] });
  });

  it('removes a permission that the role has', () => {
    expect(togglePermission({ r: ['a.read', 'b.read'], s: ['a.read'] }, 'r', 'a.read')).toEqual({
      r: ['b.read'],
      s: ['a.read'],
    });
  });

  it('adds the first permission of a role that has none', () => {
    expect(togglePermission({}, 'r', 'a.read')).toEqual({ r: ['a.read'] });
  });
});

describe('setGroup', () => {
  it('selects only the given permissions, without duplicates', () => {
    expect(setGroup({ r: ['c.read', 'a.read'] }, 'r', ['a.read', 'b.read'], true)).toEqual({
      r: ['c.read', 'a.read', 'b.read'],
    });
  });

  it('clears only the given permissions', () => {
    expect(setGroup({ r: ['a.read', 'b.read', 'c.read'], s: ['a.read'] }, 'r', ['a.read', 'b.read'], false)).toEqual({
      r: ['c.read'],
      s: ['a.read'],
    });
  });
});

describe('removeUnknown', () => {
  it('drops unknown roles and unknown permission IDs, and nothing else', () => {
    expect(
      removeUnknown(
        { r: ['a.read', 'x.gone'], ghost: ['a.read'], s: ['b.read'] },
        { clientMissing: false, unknownRoles: ['ghost'], unknownPermissions: ['x.gone'] },
      ),
    ).toEqual({ r: ['a.read'], s: ['b.read'] });
  });
});
