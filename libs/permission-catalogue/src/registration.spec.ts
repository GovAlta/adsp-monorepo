import { AjvValidationService } from '@core-services/core-common';
import type { Logger } from 'winston';
import {
  ApplicationRegistration,
  applicationRegistrySchema,
  findGrants,
  findOverlap,
  findRegistrationIssues,
  isTenantScope,
  TenantScope,
  normalizeRoles,
  validateRegistration,
} from './registration';

const context = {
  clientRoles: ['reviewer', 'supervisor'],
  permissionIds: ['form.read', 'formSubmission.read', 'file.download'],
};

describe('normalizeRoles', () => {
  it('removes roles with no permissions and duplicate IDs', () => {
    expect(normalizeRoles({ a: ['x.read', 'x.read'], b: [] })).toEqual({ a: ['x.read'] });
  });
});

describe('validateRegistration', () => {
  it('accepts known roles and permissions', () => {
    expect(
      validateRegistration({ enabled: true, roles: { reviewer: ['form.read', 'file.download'] } }, context),
    ).toEqual([]);
  });

  it('rejects a role that the client does not have', () => {
    expect(validateRegistration({ enabled: false, roles: { ghost: ['form.read'] } }, context)).toEqual([
      { path: 'roles.ghost', message: "Role 'ghost' is not a role of the client." },
    ]);
  });

  it('rejects a permission that is not in the catalogue', () => {
    expect(validateRegistration({ enabled: false, roles: { reviewer: ['form.read', 'x.gone'] } }, context)).toEqual([
      { path: 'roles.reviewer[1]', message: "Permission 'x.gone' is not in the permission catalogue." },
    ]);
  });

  it('rejects enabled with no mapped permission', () => {
    expect(validateRegistration({ enabled: true, roles: { reviewer: [] } }, context)).toEqual([
      { path: 'enabled', message: 'A registration can be turned on only when at least one role has a permission.' },
    ]);
  });

  it('accepts disabled with no mapped permission', () => {
    expect(validateRegistration({ enabled: false, roles: {} }, context)).toEqual([]);
  });

  it('checks permission positions after duplicates are removed', () => {
    expect(
      validateRegistration({ enabled: false, roles: { reviewer: ['form.read', 'form.read', 'x.gone'] } }, context),
    ).toEqual([{ path: 'roles.reviewer[1]', message: "Permission 'x.gone' is not in the permission catalogue." }]);
  });
});

describe('findRegistrationIssues', () => {
  const registration = {
    clientId: 'form-admin-app',
    enabled: true,
    roles: { reviewer: ['form.read', 'x.gone'], ghost: ['x.gone', 'a.old'] },
  };

  it('reports a missing client without unknown roles', () => {
    expect(findRegistrationIssues(registration, { clientRoles: null, permissionIds: context.permissionIds })).toEqual({
      clientMissing: true,
      unknownRoles: [],
      unknownPermissions: ['a.old', 'x.gone'],
    });
  });

  it('reports unknown roles and permissions sorted and without duplicates', () => {
    expect(findRegistrationIssues(registration, context)).toEqual({
      clientMissing: false,
      unknownRoles: ['ghost'],
      unknownPermissions: ['a.old', 'x.gone'],
    });
  });

  it('reports no issues for a valid registration', () => {
    expect(findRegistrationIssues({ roles: { reviewer: ['form.read'] } }, context)).toEqual({
      clientMissing: false,
      unknownRoles: [],
      unknownPermissions: [],
    });
  });
});

describe('applicationRegistrySchema', () => {
  const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const service = new AjvValidationService(logger);
  service.setSchema('platform:application-registry', applicationRegistrySchema);
  const validate = (value: unknown) => () => service.validate('registry', 'platform:application-registry', value);
  const registration = (overrides: Record<string, unknown> = {}) => ({
    registeringTenantId: 'core',
    tenantScope: { type: 'all' },
    clientId: 'urn:ads:platform:tenant-admin-app',
    enabled: false,
    roles: {},
    ...overrides,
  });

  it('accepts a core registration that applies in all tenants', () => {
    expect(validate({ registrations: [registration()] })).not.toThrow();
  });

  it('accepts a registration that applies in selected tenants', () => {
    const tenantScope = { type: 'selected', tenantIds: ['urn:ads:platform:tenant-service:v2:/tenants/acme'] };
    expect(validate({ registrations: [registration({ tenantScope })] })).not.toThrow();
  });

  it('rejects a registration without a registering tenant', () => {
    const { registeringTenantId: _registeringTenantId, ...withoutTenant } = registration();
    expect(validate({ registrations: [withoutTenant] })).toThrow();
  });

  it('rejects a tenant scope of an unknown type', () => {
    expect(validate({ registrations: [registration({ tenantScope: { type: 'some' } })] })).toThrow();
  });
});

describe('isTenantScope', () => {
  it.each([{ type: 'all' }, { type: 'selected', tenantIds: [] }, { type: 'selected', tenantIds: ['a', 'b'] }])(
    'accepts %j',
    (scope) => {
      expect(isTenantScope(scope)).toBe(true);
    },
  );

  it.each([
    undefined,
    null,
    'all',
    [],
    {},
    { type: 'selected' },
    { type: 'all', tenantIds: ['a'] },
    { type: 'selected', tenantIds: ['a'], note: 'x' },
    { type: 'selected', tenantIds: ['a', 'a'] },
    { type: 'selected', tenantIds: [''] },
    { type: 'selected', tenantIds: [5] },
  ])('rejects %j', (scope) => {
    expect(isTenantScope(scope)).toBe(false);
  });
});

describe('findOverlap', () => {
  const acme = 'urn:ads:platform:tenant-service:v2:/tenants/acme';
  const beta = 'urn:ads:platform:tenant-service:v2:/tenants/beta';
  const of = (
    registeringTenantId: string,
    tenantScope: TenantScope,
    clientId = 'intake-app',
  ): ApplicationRegistration => ({
    registeringTenantId,
    tenantScope,
    clientId,
    enabled: false,
    roles: {},
  });
  const inAcme = of(acme, { type: 'selected', tenantIds: [acme] });

  it('finds a core registration of the same client that applies in all tenants', () => {
    const core = of('core', { type: 'all' });
    expect(findOverlap(inAcme, [core])).toEqual({ registration: core, tenantId: acme });
  });

  it('finds a tenant registration in a core scope that names that tenant', () => {
    const core = of('core', { type: 'selected', tenantIds: [beta, acme] });
    expect(findOverlap(core, [inAcme])).toEqual({ registration: inAcme, tenantId: acme });
  });

  it('finds nothing for another client, the same registering tenant, an empty scope or other tenants', () => {
    expect(findOverlap(inAcme, [of('core', { type: 'all' }, 'other-app')])).toBeUndefined();
    expect(findOverlap(inAcme, [of(acme, { type: 'selected', tenantIds: [acme] })])).toBeUndefined();
    expect(findOverlap(of('core', { type: 'selected', tenantIds: [] }), [inAcme])).toBeUndefined();
    expect(findOverlap(inAcme, [of('core', { type: 'selected', tenantIds: [beta] })])).toBeUndefined();
  });

  it('gives all as the shared tenant when both registrations apply in all tenants', () => {
    const core = of('core', { type: 'all' });
    expect(findOverlap(of(acme, { type: 'all' }), [core])).toEqual({ registration: core, tenantId: 'all' });
  });
});

describe('findGrants', () => {
  const acme = 'urn:ads:platform:tenant-service:v2:/tenants/acme';
  const grantee = (overrides: Partial<ApplicationRegistration> = {}): ApplicationRegistration => ({
    registeringTenantId: acme,
    tenantScope: { type: 'selected', tenantIds: [acme] },
    clientId: 'my-app',
    enabled: true,
    roles: { reviewer: ['form.read'] },
    ...overrides,
  });

  it('returns a grant for a registration that maps a role to the permission', () => {
    expect(findGrants([grantee()], ['form.read'])).toEqual([
      { permissionId: 'form.read', registeringTenantId: acme, clientId: 'my-app' },
    ]);
  });

  it('returns a grant for a registration that is turned off', () => {
    expect(findGrants([grantee({ enabled: false })], ['form.read'])).toHaveLength(1);
  });

  it('returns no grant when no role maps the permission', () => {
    expect(findGrants([grantee({ roles: { reviewer: ['file.download'] } })], ['form.read'])).toEqual([]);
  });

  it('returns one grant for a registration with two roles that map the permission', () => {
    const registration = grantee({ roles: { a: ['form.read'], b: ['form.read', 'file.download'] } });
    expect(findGrants([registration], ['form.read'])).toHaveLength(1);
  });

  it('orders grants by permission, then by registration', () => {
    const other = grantee({
      registeringTenantId: 'core',
      clientId: 'urn:ads:platform:form-app',
      roles: { r: ['file.download', 'form.read'] },
    });
    const grants = findGrants([grantee(), other], ['file.download', 'form.read']);
    expect(grants.map(({ permissionId, clientId }) => `${permissionId} ${clientId}`)).toEqual([
      'file.download urn:ads:platform:form-app',
      'form.read my-app',
      'form.read urn:ads:platform:form-app',
    ]);
  });
});
