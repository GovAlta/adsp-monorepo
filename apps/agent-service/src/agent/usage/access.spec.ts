import { AdspId, type User } from '@abgov/adsp-service-sdk';
import { canViewKeyUsage, parseTenantNames } from './access';

const PLATFORM = { id: AdspId.parse('urn:ads:platform:tenant-service:v2:/tenants/platform'), name: 'Platform' };
const OTHER = { id: AdspId.parse('urn:ads:platform:tenant-service:v2:/tenants/other'), name: 'other' };
const TENANT_NAMES = parseTenantNames(' platform, autotest ,');

function tenantUser(tenant: typeof PLATFORM, roles: string[]): User {
  return { id: 'user-1', name: 'Tester', isCore: false, tenantId: tenant.id, roles } as User;
}

describe('canViewKeyUsage', () => {
  it('lets core realm users see the key usage', () => {
    // Arrange
    const user = { id: 'core-1', name: 'Core', isCore: true, roles: [] } as User;

    // Act
    const allowed = canViewKeyUsage(user, undefined, TENANT_NAMES);

    // Assert
    expect(allowed).toBe(true);
  });

  it('lets a tenant admin of a listed tenant see it, whatever the case of the tenant name', () => {
    // Act
    const allowed = canViewKeyUsage(tenantUser(PLATFORM, ['tenant-admin']), PLATFORM, TENANT_NAMES);

    // Assert
    expect(allowed).toBe(true);
  });

  it('refuses a user of a listed tenant who is not a tenant admin', () => {
    // Act
    const allowed = canViewKeyUsage(tenantUser(PLATFORM, ['agent-user']), PLATFORM, TENANT_NAMES);

    // Assert
    expect(allowed).toBe(false);
  });

  it('refuses a tenant admin of a tenant that is not listed', () => {
    // Act
    const allowed = canViewKeyUsage(tenantUser(OTHER, ['tenant-admin']), OTHER, TENANT_NAMES);

    // Assert
    expect(allowed).toBe(false);
  });

  it('refuses a tenant admin whose token is for another tenant than the one named', () => {
    // Act
    const allowed = canViewKeyUsage(tenantUser(OTHER, ['tenant-admin']), PLATFORM, TENANT_NAMES);

    // Assert
    expect(allowed).toBe(false);
  });
});
