import { removeUnknown, setGroup } from './registrationEdits';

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
