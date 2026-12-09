import { formCatalogue } from './testing';
import { HttpMethod } from './types';
import { validateCatalogue } from './validate';

describe('validateCatalogue', () => {
  const service = 'urn:ads:platform:form-service';

  it('accepts the Form catalogue', () => {
    expect(validateCatalogue(formCatalogue())).toEqual([]);
  });

  it('reports a missing permission name', () => {
    const catalogue = formCatalogue();
    delete catalogue.permissions[0].name;

    expect(validateCatalogue(catalogue)).toContainEqual({ path: 'permissions[0].name', message: "'name' is required." });
  });

  it('reports a missing group service', () => {
    const catalogue = formCatalogue();
    delete catalogue.groups[1].service;

    expect(validateCatalogue(catalogue)).toContainEqual({ path: 'groups[1].service', message: "'service' is required." });
  });

  it('reports lists that are not arrays', () => {
    expect(validateCatalogue({ groups: null, permissions: {} } as never)).toEqual([
      { path: 'groups', message: "'groups' must be a list." },
      { path: 'permissions', message: "'permissions' must be a list." },
    ]);
  });

  it('reports a permission with no endpoints', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[4].endpoints = [];

    expect(validateCatalogue(catalogue)).toContainEqual({
      path: 'permissions[4].endpoints',
      message: "Permission 'form.read' must have at least one endpoint.",
    });
  });

  it('reports a duplicate permission ID', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[5].id = 'form.read';

    expect(validateCatalogue(catalogue)).toContainEqual({
      path: 'permissions[5].id',
      message: "Permission ID 'form.read' is used more than once.",
    });
  });

  it('reports a permission ID that is not resource.operation in camelCase', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[4].id = 'Form.Read';

    expect(validateCatalogue(catalogue)).toContainEqual({
      path: 'permissions[4].id',
      message: "Permission ID 'Form.Read' must have the form resource.operation in camelCase.",
    });
  });

  it('reports an endpoint that is in two permissions', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[5].endpoints.push({ method: 'GET', path: '/form/v1/forms' });

    expect(validateCatalogue(catalogue)).toContainEqual({
      path: 'permissions[5].endpoints[1]',
      message: `GET /form/v1/forms on ${service} is in both 'form.read' and 'form.create'.`,
    });
  });

  it('reports the same endpoint written differently', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[5].endpoints.push({ method: 'GET', path: '/Form/v1/forms/:id' });

    expect(validateCatalogue(catalogue)).toContainEqual({
      path: 'permissions[5].endpoints[1]',
      message: `GET /Form/v1/forms/:id on ${service} is in both 'form.read' and 'form.create'.`,
    });
  });

  it('reports overlapping endpoints where neither is more specific', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[5].endpoints.push({ method: 'GET', path: '/form/v1/drafts/active/:part' });
    catalogue.permissions[6].endpoints.push({ method: 'GET', path: '/form/v1/drafts/:draftId/history' });

    expect(validateCatalogue(catalogue)).toEqual([
      {
        path: 'permissions[6].endpoints[1]',
        message: `GET /form/v1/drafts/:draftId/history on ${service} is in both 'form.create' and 'form.save'.`,
      },
    ]);
  });

  it('allows a literal endpoint that is more specific than a parameter endpoint of another permission', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[5].endpoints.push({ method: 'GET', path: '/form/v1/forms/active' });

    expect(validateCatalogue(catalogue)).toEqual([]);
  });

  it('allows the same path in permissions of different services', () => {
    const catalogue = formCatalogue();
    catalogue.groups.push({ id: 'files', service: 'urn:ads:platform:file-service', name: 'Files' });
    catalogue.permissions.push({
      id: 'file.read',
      name: 'View files',
      description: 'Retrieve file metadata.',
      service: 'urn:ads:platform:file-service',
      group: 'files',
      endpoints: [{ method: 'GET', path: '/form/v1/forms' }],
    });

    expect(validateCatalogue(catalogue)).toEqual([]);
  });

  it('reports a group that does not exist', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[4].group = 'nope';

    expect(validateCatalogue(catalogue)).toContainEqual({
      path: 'permissions[4].group',
      message: `Group 'nope' does not exist for service ${service}.`,
    });
  });

  it('reports a group of another service', () => {
    const catalogue = formCatalogue();
    catalogue.groups.push({ id: 'files', service: 'urn:ads:platform:file-service', name: 'Files' });
    catalogue.permissions[4].group = 'files';

    expect(validateCatalogue(catalogue)).toContainEqual({
      path: 'permissions[4].group',
      message: `Group 'files' does not exist for service ${service}.`,
    });
  });

  it('reports a duplicate group ID in one service', () => {
    const catalogue = formCatalogue();
    catalogue.groups.push({ id: 'forms', service, name: 'More forms' });

    expect(validateCatalogue(catalogue)).toContainEqual({
      path: 'groups[5].id',
      message: `Group ID 'forms' is used more than once for service ${service}.`,
    });
  });

  it('reports a method that is not allowed', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[4].endpoints[0].method = 'HEAD' as HttpMethod;

    expect(validateCatalogue(catalogue)).toContainEqual({
      path: 'permissions[4].endpoints[0].method',
      message: "Method 'HEAD' is not allowed.",
    });
  });

  it.each(['/form/v1/*', '/form/v1/forms/', 'form/v1/forms', '/form/v1/:id?', '/form//v1'])(
    'reports the path %s',
    (path) => {
      const catalogue = formCatalogue();
      catalogue.permissions[4].endpoints[0].path = path;

      expect(validateCatalogue(catalogue)).toContainEqual({
        path: 'permissions[4].endpoints[0].path',
        message: `Path '${path}' must start with / and contain only literal segments or :name parameters.`,
      });
    },
  );

  it.each(['/', '/health', '/swagger/docs/v1'])('reports the service-level endpoint GET %s', (path) => {
    const catalogue = formCatalogue();
    catalogue.permissions[4].endpoints[0].path = path;

    expect(validateCatalogue(catalogue)).toContainEqual({
      path: 'permissions[4].endpoints[0]',
      message: `GET ${path} is a service-level endpoint and cannot be in the catalogue.`,
    });
  });
});
