import { parseRoles, roleLabel } from './tenantRoles';

describe('tenantRoles', () => {
  const tenantAdmin = 'urn:ads:platform:tenant-service:tenant-admin';

  it('labels tenant admins and members', () => {
    expect(roleLabel([tenantAdmin, 'urn:ads:platform:form-service:form-admin'])).toBe('Tenant admin');
    expect(roleLabel(['urn:ads:platform:form-service:form-admin'])).toBe('Member');
    expect(roleLabel([])).toBe('Member');
  });

  it('groups platform service, tenant service and realm roles', () => {
    expect(parseRoles([tenantAdmin, 'urn:ads:my-tenant:intake-service:reviewer', 'reviewer'])).toEqual({
      platform: [{ service: 'tenant-service', role: 'tenant-admin' }],
      tenant: [{ namespace: 'my-tenant', service: 'intake-service', role: 'reviewer' }],
      realm: ['reviewer'],
      total: 3,
    });
  });
});
