import type { PlatformRole } from './access';
import { FORM_ADMIN, resolveTenantScope, VALUE_READER } from './access';
import { getMemberships } from './adsp/memberships';
import { testUser } from './testing';

jest.mock('./adsp/memberships', () => ({ getMemberships: jest.fn() }));

const tenant = (realm: string) => ({ id: `urn:t:${realm}`, realm });
const userWith = (platformRole: PlatformRole) => testUser({ platformRole });

describe('resolveTenantScope', () => {
  beforeEach(() => {
    jest.mocked(getMemberships).mockReset();
  });

  it('lets an admin read every tenant without reading memberships', async () => {
    const scope = await resolveTenantScope(userWith('admin'), VALUE_READER);

    expect(scope.allows(tenant('r1'))).toBe(true);
    expect(getMemberships).not.toHaveBeenCalled();
  });

  it('lets an operator read only the tenants where they hold the reader role', async () => {
    jest.mocked(getMemberships).mockResolvedValue([
      { id: 'urn:t:r1', name: 'One', realm: 'r1', roles: ['urn:ads:platform:value-service:value-reader'] },
      { id: 'urn:t:r2', name: 'Two', realm: 'r2', roles: ['urn:ads:platform:form-service:form-admin'] },
    ]);

    const scope = await resolveTenantScope(userWith('operator'), VALUE_READER);

    expect(scope.allows(tenant('r1'))).toBe(true);
    expect(scope.allows(tenant('r2'))).toBe(false);
    expect(scope.allows(tenant('r3'))).toBe(false);
  });

  it('reads the role of the reader asked for', async () => {
    jest
      .mocked(getMemberships)
      .mockResolvedValue([
        { id: 'urn:t:r2', name: 'Two', realm: 'r2', roles: ['urn:ads:platform:form-service:form-admin'] },
      ]);

    const scope = await resolveTenantScope(userWith('operator'), FORM_ADMIN);

    expect(scope.allows(tenant('r2'))).toBe(true);
  });

  it('lets an operator read nothing when memberships are unavailable', async () => {
    jest.mocked(getMemberships).mockResolvedValue(null);

    const scope = await resolveTenantScope(userWith('operator'), VALUE_READER);

    expect(scope.allows(tenant('r1'))).toBe(false);
  });
});
