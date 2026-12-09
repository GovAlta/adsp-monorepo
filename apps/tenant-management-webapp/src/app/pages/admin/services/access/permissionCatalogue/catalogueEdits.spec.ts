import { Permission } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { canRemoveGroup, removeGroup, removePermission, upsertGroup, upsertPermission } from './catalogueEdits';

const service = 'urn:ads:platform:form-service';
const ids = (permissions: Permission[]) => permissions.map(({ id }) => id);

const archive: Permission = {
  id: 'form.archive',
  name: 'Archive forms',
  description: 'Archive existing forms.',
  service,
  group: 'forms',
  endpoints: [{ method: 'POST', path: '/form/v1/forms/:formId/archive' }],
};

describe('upsertPermission', () => {
  it('adds a new permission after the last permission of its group', () => {
    const result = upsertPermission(formCatalogue(), archive);

    const index = ids(result.permissions).indexOf('form.archive');
    expect(ids(result.permissions)[index - 1]).toBe('form.delete');
    expect(result.permissions).toHaveLength(24);
  });

  it('adds a permission at the end when its group has no permissions', () => {
    const catalogue = formCatalogue();
    catalogue.groups.push({ id: 'archives', service, name: 'Archives' });

    const result = upsertPermission(catalogue, { ...archive, group: 'archives' });

    expect(ids(result.permissions).pop()).toBe('form.archive');
  });

  it('replaces an edited permission in place', () => {
    const catalogue = formCatalogue();
    const edited = { ...catalogue.permissions[4], name: 'Read forms' };

    const result = upsertPermission(catalogue, edited, 'form.read');

    expect(result.permissions[4]).toEqual(edited);
    expect(result.permissions).toHaveLength(23);
  });

  it('does not change the given catalogue', () => {
    const catalogue = formCatalogue();

    upsertPermission(catalogue, archive);

    expect(catalogue.permissions).toHaveLength(23);
  });
});

describe('removePermission', () => {
  it('removes the permission', () => {
    const result = removePermission(formCatalogue(), 'form.read');

    expect(ids(result.permissions)).not.toContain('form.read');
    expect(result.permissions).toHaveLength(22);
  });
});

describe('upsertGroup', () => {
  it('adds a new group at the end', () => {
    const result = upsertGroup(formCatalogue(), { id: 'archives', service, name: 'Archives' });

    expect(result.groups.map(({ id }) => id).pop()).toBe('archives');
  });

  it('renames the references when a group ID changes', () => {
    const result = upsertGroup(formCatalogue(), { id: 'formInstances', service, name: 'Forms' }, { service, id: 'forms' });

    expect(result.groups[1].id).toBe('formInstances');
    expect(result.permissions.filter(({ group }) => group === 'formInstances')).toHaveLength(5);
    expect(result.permissions.filter(({ group }) => group === 'forms')).toHaveLength(0);
  });
});

describe('removeGroup and canRemoveGroup', () => {
  it('cannot remove a group that has permissions', () => {
    expect(canRemoveGroup(formCatalogue(), service, 'forms')).toBe(false);
    expect(() => removeGroup(formCatalogue(), service, 'forms')).toThrow(
      "Remove or move this group's permissions first.",
    );
  });

  it('removes a group with no permissions', () => {
    const catalogue = formCatalogue();
    catalogue.groups.push({ id: 'archives', service, name: 'Archives' });

    expect(canRemoveGroup(catalogue, service, 'archives')).toBe(true);
    expect(removeGroup(catalogue, service, 'archives').groups.map(({ id }) => id)).not.toContain('archives');
  });
});
