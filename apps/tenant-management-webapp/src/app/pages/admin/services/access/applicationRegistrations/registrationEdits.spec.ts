import { removeUnknown, setGroup, setGroupSelection } from './registrationEdits';

describe('setGroupSelection', () => {
  const groupIds = ['form.read', 'form.create', 'form.save'];

  it('adds newly selected permissions of the group after the existing ones', () => {
    expect(
      setGroupSelection({ r: ['form.read', 'file.download'] }, 'r', groupIds, ['form.read', 'form.create']),
    ).toEqual({
      r: ['form.read', 'file.download', 'form.create'],
    });
  });

  it('removes the permissions of the group that are no longer selected, and keeps other groups', () => {
    expect(setGroupSelection({ r: ['form.read', 'file.download'], s: ['form.read'] }, 'r', groupIds, [])).toEqual({
      r: ['file.download'],
      s: ['form.read'],
    });
  });

  it('starts the list of a role that has none', () => {
    expect(setGroupSelection({}, 'r', groupIds, ['form.save'])).toEqual({ r: ['form.save'] });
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
