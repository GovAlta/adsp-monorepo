import type { ApplicationRegistration, PermissionCatalogue } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { createLookups } from './lookups';

const TENANT_A = 'urn:ads:platform:tenant-service:v2:/tenants/a';
const TENANT_B = 'urn:ads:platform:tenant-service:v2:/tenants/b';

const registration = (registeringTenantId: string, clientId = 'forms-app'): ApplicationRegistration => ({
  registeringTenantId,
  tenantScope:
    registeringTenantId === 'core' ? { type: 'all' } : { type: 'selected', tenantIds: [registeringTenantId] },
  clientId,
  enabled: true,
  roles: { clerk: ['form.read'] },
});

const withEndpoint = (catalogue: PermissionCatalogue, permissionId: string, method: 'GET', path: string) => {
  catalogue.permissions.find(({ id }) => id === permissionId).endpoints.push({ method, path });
  return catalogue;
};

describe('createLookups', () => {
  describe('findRegistrations', () => {
    const tenantA = registration(TENANT_A);
    const tenantB = registration(TENANT_B);
    const core = registration('core');

    it('finds the tenant and core registrations of a client', () => {
      const lookups = createLookups([tenantA, tenantB, core], formCatalogue());

      expect(lookups.findRegistrations(TENANT_A, 'forms-app')).toEqual({ tenant: [tenantA], core: [core] });
    });

    it('finds no registration for another client', () => {
      const lookups = createLookups([tenantA, tenantB, core], formCatalogue());

      expect(lookups.findRegistrations(TENANT_A, 'other-app')).toEqual({ tenant: [], core: [] });
    });

    it('returns both registrations when the registry has a duplicate', () => {
      const lookups = createLookups([tenantA, registration(TENANT_A)], formCatalogue());

      expect(lookups.findRegistrations(TENANT_A, 'forms-app').tenant).toHaveLength(2);
    });
  });

  describe('findPermission', () => {
    it('finds the permission of an exact endpoint', () => {
      expect(createLookups([], formCatalogue()).findPermission('GET', '/form/v1/forms')).toEqual({
        kind: 'found',
        permissionId: 'form.read',
      });
    });

    it('finds the permission of a parameter endpoint', () => {
      expect(createLookups([], formCatalogue()).findPermission('GET', '/form/v1/forms/123')).toEqual({
        kind: 'found',
        permissionId: 'form.read',
      });
    });

    it('prefers the more specific endpoint', () => {
      const catalogue = withEndpoint(formCatalogue(), 'formDefinition.read', 'GET', '/form/v1/forms/active');

      expect(createLookups([], catalogue).findPermission('GET', '/form/v1/forms/active')).toEqual({
        kind: 'found',
        permissionId: 'formDefinition.read',
      });
    });

    it('matches a trailing slash, another case and HEAD', () => {
      const lookups = createLookups([], formCatalogue());

      for (const [method, path] of [
        ['GET', '/form/v1/forms/'],
        ['GET', '/Form/V1/Forms'],
        ['HEAD', '/form/v1/forms'],
      ]) {
        expect(lookups.findPermission(method, path)).toEqual({ kind: 'found', permissionId: 'form.read' });
      }
    });

    it('finds nothing for an endpoint not in the catalogue', () => {
      const lookups = createLookups([], formCatalogue());

      expect(lookups.findPermission('GET', '/form/v1/unknown')).toEqual({ kind: 'none' });
      expect(lookups.findPermission('PUT', '/form/v1/forms')).toEqual({ kind: 'none' });
    });

    it('treats request segments as text', () => {
      const lookups = createLookups([], formCatalogue());

      expect(lookups.findPermission('GET', '/form/v1/:formId')).toEqual({ kind: 'none' });
      expect(lookups.findPermission('GET', '/form/v1/forms/:x')).toEqual({ kind: 'found', permissionId: 'form.read' });
    });

    it('needs a non-empty segment for a parameter', () => {
      expect(createLookups([], formCatalogue()).findPermission('GET', '/form/v1/forms//')).toEqual({ kind: 'none' });
    });

    it('reports a tie between services as ambiguous', () => {
      const catalogue = formCatalogue();
      catalogue.permissions.push(
        {
          id: 'item.read',
          name: 'Items',
          description: 'Items.',
          service: 'urn:ads:platform:a-service',
          group: 'items',
          endpoints: [{ method: 'GET', path: '/shared/v1/items/:id' }],
        },
        {
          id: 'thing.read',
          name: 'Things',
          description: 'Things.',
          service: 'urn:ads:platform:b-service',
          group: 'things',
          endpoints: [{ method: 'GET', path: '/shared/v1/items/:itemId' }],
        },
      );

      expect(createLookups([], catalogue).findPermission('GET', '/shared/v1/items/1')).toEqual({ kind: 'ambiguous' });
    });
  });
});
