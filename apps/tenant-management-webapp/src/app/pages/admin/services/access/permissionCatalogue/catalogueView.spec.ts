import { PermissionCatalogue } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { filterPermissions, groupByServiceAndGroup } from './catalogueView';

const fileService = 'urn:ads:platform:file-service';
const formService = 'urn:ads:platform:form-service';

const withFiles = (): PermissionCatalogue => {
  const catalogue = formCatalogue();
  catalogue.groups.unshift({ id: 'files', service: fileService, name: 'Files' });
  catalogue.permissions.push({
    id: 'file.upload',
    name: 'Upload files',
    description: 'Upload new files to the File Service.',
    service: fileService,
    group: 'files',
    endpoints: [{ method: 'POST', path: '/file/v1/files' }],
  });
  return catalogue;
};

const ids = (permissions: { id: string }[]) => permissions.map(({ id }) => id);

describe('filterPermissions', () => {
  it('returns every permission without search or service', () => {
    expect(filterPermissions(formCatalogue(), '', null)).toHaveLength(23);
  });

  it('matches the permission ID', () => {
    expect(ids(filterPermissions(formCatalogue(), 'formAccess.readRequirements', null))).toEqual([
      'formAccess.readRequirements',
    ]);
  });

  it('matches the name, ignoring case', () => {
    expect(ids(filterPermissions(formCatalogue(), 'view FORMS', null))).toEqual(['form.read']);
  });

  it('matches the description', () => {
    expect(ids(filterPermissions(formCatalogue(), 'disposition', null))).toEqual(['formSubmission.setDisposition']);
  });

  it('matches an endpoint path', () => {
    expect(ids(filterPermissions(formCatalogue(), 'access-requests', null))).toEqual([
      'formAccess.create',
      'formAccess.read',
      'formAccess.review',
      'formAccess.delete',
    ]);
  });

  it('filters by service', () => {
    expect(ids(filterPermissions(withFiles(), '', fileService))).toEqual(['file.upload']);
  });

  it('applies the search and the service together', () => {
    expect(filterPermissions(withFiles(), 'upload', formService)).toEqual([]);
  });
});

describe('groupByServiceAndGroup', () => {
  it('keeps the catalogue order of services, groups and permissions', () => {
    const catalogue = withFiles();

    const result = groupByServiceAndGroup(catalogue, catalogue.permissions);

    expect(result.map(({ service }) => service)).toEqual([fileService, formService]);
    expect(result[1].groups.map(({ group, permissions }) => [group.id, permissions.length])).toEqual([
      ['formDefinitions', 4],
      ['forms', 5],
      ['submissions', 5],
      ['dataRegisters', 4],
      ['accessRequests', 5],
    ]);
  });

  it('keeps groups with no permissions when includeEmpty is true', () => {
    const catalogue = formCatalogue();
    catalogue.groups.push({ id: 'archives', service: formService, name: 'Archives' });

    const result = groupByServiceAndGroup(catalogue, catalogue.permissions, { includeEmpty: true });

    expect(result[0].groups.map(({ group }) => group.id)).toContain('archives');
  });

  it('leaves out groups and services with no permissions left', () => {
    const catalogue = withFiles();

    const result = groupByServiceAndGroup(catalogue, filterPermissions(catalogue, 'disposition', null));

    expect(result).toHaveLength(1);
    expect(result[0].groups.map(({ group }) => group.id)).toEqual(['submissions']);
  });
});
