import {
  compareEndpointSpecificity,
  diffPermissionIds,
  endpointsConflict,
  endpointsOverlap,
  isSameCatalogue,
} from './compare';
import { formCatalogue } from './testing';
import { PermissionEndpoint } from './types';

describe('endpointsOverlap', () => {
  const endpoint = (path: string, method: PermissionEndpoint['method'] = 'GET'): PermissionEndpoint => ({ method, path });

  it.each([
    ['/file/v1/files/:fileId', '/file/v1/files/:id'],
    ['/file/v1/files/:fileId', '/file/v1/files/active'],
    ['/File/v1/files', '/file/v1/files'],
    ['/file/v1/files', '/file/v1/files'],
  ])('is true for %s and %s', (a, b) => {
    expect(endpointsOverlap(endpoint(a), endpoint(b))).toBe(true);
  });

  it.each([
    ['a different method', endpoint('/file/v1/files'), endpoint('/file/v1/files', 'POST')],
    ['a different segment count', endpoint('/file/v1/files'), endpoint('/file/v1/files/:fileId')],
    ['different literals', endpoint('/file/v1/files/:fileId'), endpoint('/file/v1/types/:typeId')],
  ])('is false for %s', (_case, a, b) => {
    expect(endpointsOverlap(a, b)).toBe(false);
  });
});

describe('endpointsConflict', () => {
  const endpoint = (path: string, method: PermissionEndpoint['method'] = 'GET'): PermissionEndpoint => ({ method, path });

  it.each([
    ['the same shape with other parameter names', '/file/v1/files/:fileId', '/file/v1/files/:id'],
    ['the same literals in another case', '/File/v1/files', '/file/v1/files'],
  ])('is true for %s', (_case, a, b) => {
    expect(endpointsConflict(endpoint(a), endpoint(b))).toBe(true);
    expect(endpointsConflict(endpoint(b), endpoint(a))).toBe(true);
  });

  it('is false when a literal endpoint is more specific than a parameter endpoint', () => {
    const literal = endpoint('/subscription/v1/subscribers/my-subscriber');
    const parameter = endpoint('/subscription/v1/subscribers/:subscriber');

    expect(endpointsConflict(literal, parameter)).toBe(false);
    expect(endpointsConflict(parameter, literal)).toBe(false);
  });

  it('is false for crossed shapes, because the leftmost literal decides', () => {
    const definition = endpoint('/value/v1/definitions/:namespace/:name');
    const value = endpoint('/value/v1/:namespace/values/:name');

    expect(endpointsConflict(definition, value)).toBe(false);
    expect(endpointsConflict(value, definition)).toBe(false);
  });

  it('is false for endpoints that do not overlap', () => {
    expect(endpointsConflict(endpoint('/file/v1/files'), endpoint('/file/v1/files', 'POST'))).toBe(false);
  });
});

describe('compareEndpointSpecificity', () => {
  const endpoint = (path: string): PermissionEndpoint => ({ method: 'GET', path });

  it('ranks a literal before a parameter in the same segment', () => {
    const literal = endpoint('/subscription/v1/subscribers/my-subscriber');
    const parameter = endpoint('/subscription/v1/subscribers/:subscriber');

    expect(compareEndpointSpecificity(literal, parameter)).toBeLessThan(0);
    expect(compareEndpointSpecificity(parameter, literal)).toBeGreaterThan(0);
  });

  it('lets the leftmost literal decide crossed shapes', () => {
    const definition = endpoint('/value/v1/definitions/:namespace/:name');
    const value = endpoint('/value/v1/:namespace/values/:name');

    expect(compareEndpointSpecificity(definition, value)).toBeLessThan(0);
    expect(compareEndpointSpecificity(value, definition)).toBeGreaterThan(0);
  });

  it('ignores literals after the first segment that decides', () => {
    expect(compareEndpointSpecificity(endpoint('/a/x/:p/:q'), endpoint('/a/:y/b/c'))).toBeLessThan(0);
  });

  it('gives 0 for the same shape', () => {
    expect(compareEndpointSpecificity(endpoint('/file/v1/files/:fileId'), endpoint('/File/v1/files/:id'))).toBe(0);
  });

  it('sorts the endpoints that match one request with the one the proxy uses first', () => {
    const matches = [
      endpoint('/audit/v1/:namespace/events/:id'),
      endpoint('/audit/v1/:namespace/events/export'),
    ].sort(compareEndpointSpecificity);

    expect(matches[0].path).toBe('/audit/v1/:namespace/events/export');
  });
});

describe('isSameCatalogue', () => {
  it('is true when only lastChange differs', () => {
    const a = { ...formCatalogue(), lastChange: { userId: 'a', userName: 'A', at: '2026-12-10T00:00:00Z' } };
    const b = { ...formCatalogue(), lastChange: { userId: 'b', userName: 'B', at: '2026-12-11T00:00:00Z' } };

    expect(isSameCatalogue(a, b)).toBe(true);
  });

  it('is true when the keys are in a different order', () => {
    const b = formCatalogue();
    const [first] = b.permissions;
    b.permissions[0] = {
      endpoints: first.endpoints,
      group: first.group,
      service: first.service,
      description: first.description,
      name: first.name,
      id: first.id,
    };

    expect(isSameCatalogue(formCatalogue(), b)).toBe(true);
  });

  it('is false when a description differs', () => {
    const b = formCatalogue();
    b.permissions[0].description = 'Changed.';

    expect(isSameCatalogue(formCatalogue(), b)).toBe(false);
  });

  it('is false when the permission order differs', () => {
    const b = formCatalogue();
    b.permissions.reverse();

    expect(isSameCatalogue(formCatalogue(), b)).toBe(false);
  });
});

describe('diffPermissionIds', () => {
  it('lists the added, changed and removed permission IDs, sorted', () => {
    const before = formCatalogue();
    const after = formCatalogue();
    after.permissions = after.permissions.filter(({ id }) => id !== 'form.delete' && id !== 'form.create');
    after.permissions.find(({ id }) => id === 'form.read').name = 'Read forms';
    after.permissions.find(({ id }) => id === 'dataRegister.read').description = 'Changed.';
    after.permissions.push({ ...after.permissions[0], id: 'form.archive' }, { ...after.permissions[0], id: 'form.audit' });

    expect(diffPermissionIds(before, after)).toEqual({
      added: ['form.archive', 'form.audit'],
      changed: ['dataRegister.read', 'form.read'],
      removed: ['form.create', 'form.delete'],
    });
  });
});
