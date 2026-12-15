/* eslint-disable @typescript-eslint/no-empty-function */
import { AssertRole, hasServiceRole, isAllowedTenant, isAllowedUser } from './assert';
import { adspId, AdspId } from '../utils';
import { User } from './user';
import { AssertCoreRole, UnauthorizedUserError } from '.';

const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
const otherTenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/other`;

class TestEntity {
  @AssertRole('test', 'const-tester')
  static requireConstantRoleOnStatic(_user: User) {}

  // This is not proper usage since the instance property of 'roles' is not available in a static context.
  @AssertRole('test', null, 'roles')
  static requireDynamicRoleOnStatic(_user: User) {}

  constructor(private tenantId: AdspId, private roles: string[], private roles2?: string[]) {}

  @AssertRole('test', 'const-tester')
  requireConstantRole(_user: User) {}

  @AssertRole('test', ['const-tester', 'const-tester-2'])
  requireOneOfConstantRoles(_user: User) {}

  @AssertRole('test', null, 'roles')
  requireDynamicRole(_user: User) {}

  @AssertRole('test', null, ['roles', 'roles2'])
  requireOneOfDynamicRoleProperties(_user: User) {}

  @AssertRole('test', 'const-tester', null, true)
  requireConstantRoleAllowCore(_user: User) {}

  @AssertCoreRole('test', 'const-tester')
  requireCoreConstantRole(_user: User) {}
}

describe('assert', () => {
  describe('AssertRole', () => {
    describe('static method', () => {
      it('can assert constant tenant role', () => {
        const user = {
          tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
          id: 'tester',
          roles: ['const-tester'],
        };
        TestEntity.requireConstantRoleOnStatic(user as unknown as User);
      });

      it('can throw for missing tenant role', () => {
        const user = {
          tenantId,
          id: 'tester',
          roles: [],
        };
        expect(() => TestEntity.requireConstantRoleOnStatic(user as unknown as User)).toThrowError(
          UnauthorizedUserError
        );
      });
    });

    describe('static method dynamic roles', () => {
      it('can throw for missing role', () => {
        const user = {
          tenantId,
          id: 'tester',
          roles: ['roles'],
        };
        expect(() => TestEntity.requireDynamicRoleOnStatic(user as unknown as User)).toThrowError(
          UnauthorizedUserError
        );
      });

      it('can throw for missing property name as role', () => {
        const user = {
          tenantId,
          id: 'tester',
          roles: [],
        };
        expect(() => TestEntity.requireDynamicRoleOnStatic(user as unknown as User)).toThrowError(
          UnauthorizedUserError
        );
      });
    });

    describe('instance method', () => {
      it('can assert constant tenant role', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
          id: 'tester',
          roles: ['const-tester'],
        };
        entity.requireConstantRole(user as unknown as User);
      });

      it('can throw for falsy user', () => {
        const entity = new TestEntity(tenantId, []);
        expect(() => entity.requireConstantRole(null)).toThrowError(UnauthorizedUserError);
      });

      it('can throw for falsy roles', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
          id: 'tester',
          roles: null,
        };
        expect(() => entity.requireConstantRole(user as unknown as User)).toThrowError(UnauthorizedUserError);
      });

      it('can throw for missing tenant role', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          tenantId,
          id: 'tester',
          roles: [],
        };
        expect(() => entity.requireConstantRole(user as unknown as User)).toThrowError(UnauthorizedUserError);
      });

      it('can throw for core user', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          isCore: true,
          id: 'tester',
          roles: ['const-tester'],
        };
        expect(() => entity.requireConstantRole(user as unknown as User)).toThrowError(UnauthorizedUserError);
      });

      it('can throw for user of wrong tenant', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test-2`,
          id: 'tester',
          roles: ['const-tester'],
        };
        expect(() => entity.requireConstantRole(user as unknown as User)).toThrowError(UnauthorizedUserError);
      });
    });

    describe('instance method one of roles', () => {
      it('can assert constant tenant role', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
          id: 'tester',
          roles: ['const-tester-2'],
        };
        entity.requireOneOfConstantRoles(user as unknown as User);
      });

      it('can throw for missing all roles', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          tenantId,
          id: 'tester',
          roles: ['tester-3'],
        };
        expect(() => entity.requireConstantRole(user as unknown as User)).toThrowError(UnauthorizedUserError);
      });
    });

    describe('instance method dynamic roles', () => {
      it('can assert constant tenant role', () => {
        const entity = new TestEntity(tenantId, ['dynamic-tester']);
        const user = {
          tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
          id: 'tester',
          roles: ['dynamic-tester'],
        };
        entity.requireDynamicRole(user as unknown as User);
      });

      it('can throw for missing all roles', () => {
        const entity = new TestEntity(tenantId, ['dynamic-tester']);
        const user = {
          tenantId,
          id: 'tester',
          roles: [],
        };
        expect(() => entity.requireConstantRole(user as unknown as User)).toThrowError(UnauthorizedUserError);
      });
    });

    describe('instance method dynamic roles one of role properties', () => {
      it('can assert constant tenant role', () => {
        const entity = new TestEntity(tenantId, ['dynamic-tester'], ['dynamic-tester-2']);
        const user = {
          tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
          id: 'tester',
          roles: ['dynamic-tester-2'],
        };
        entity.requireOneOfDynamicRoleProperties(user as unknown as User);
      });

      it('can throw for missing all roles', () => {
        const entity = new TestEntity(tenantId, ['dynamic-tester']);
        const user = {
          tenantId,
          id: 'tester',
          roles: [],
        };
        expect(() => entity.requireOneOfDynamicRoleProperties(user as unknown as User)).toThrowError(
          UnauthorizedUserError
        );
      });
    });

    describe('instance method allow core', () => {
      it('can assert constant tenant role', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
          id: 'tester',
          roles: ['const-tester'],
        };
        entity.requireConstantRoleAllowCore(user as unknown as User);
      });

      it('can assert constant core role', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          isCore: true,
          id: 'tester',
          roles: ['const-tester'],
        };
        entity.requireConstantRoleAllowCore(user as unknown as User);
      });
    });
  });

  describe('AssertCoreRole', () => {
    describe('instance method', () => {
      it('can assert constant core role', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          isCore: true,
          id: 'tester',
          roles: ['const-tester'],
        };
        entity.requireCoreConstantRole(user as unknown as User);
      });

      it('can throw for falsy user', () => {
        const entity = new TestEntity(tenantId, []);
        expect(() => entity.requireCoreConstantRole(null)).toThrowError(UnauthorizedUserError);
      });

      it('can throw for falsy roles', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          isCore: true,
          id: 'tester',
          roles: null,
        };
        expect(() => entity.requireCoreConstantRole(user as unknown as User)).toThrowError(UnauthorizedUserError);
      });

      it('can throw for tenant user', () => {
        const entity = new TestEntity(tenantId, []);
        const user = {
          tenantId,
          id: 'tester',
          roles: ['const-tester'],
        };
        expect(() => entity.requireCoreConstantRole(user as unknown as User)).toThrowError(UnauthorizedUserError);
      });
    });
  });

  describe('isAllowedTenant', () => {
    it('allows a user of the tenant', () => {
      expect(isAllowedTenant({ tenantId, roles: [] } as unknown as User, tenantId)).toBe(true);
    });

    it('allows a tenant user when there is no tenant context', () => {
      expect(isAllowedTenant({ tenantId, roles: [] } as unknown as User, null)).toBe(true);
    });

    it('denies a user of another tenant', () => {
      expect(isAllowedTenant({ tenantId: otherTenantId, roles: [] } as unknown as User, tenantId)).toBe(false);
    });

    it('denies a core user unless core is allowed', () => {
      const user = { isCore: true, roles: [] } as unknown as User;
      expect(isAllowedTenant(user, tenantId)).toBe(false);
      expect(isAllowedTenant(user, tenantId, true)).toBe(true);
    });

    it('denies a falsy user', () => {
      expect(isAllowedTenant(null, tenantId, true)).toBe(false);
    });
  });

  describe('hasServiceRole', () => {
    it('allows a user with one of the roles', () => {
      expect(hasServiceRole({ roles: ['reader'] } as unknown as User, ['writer', 'reader'])).toBe(true);
    });

    it('denies a user without the roles', () => {
      expect(hasServiceRole({ roles: ['other'] } as unknown as User, 'reader')).toBe(false);
    });

    it('allows a proxy-authorized user without the roles', () => {
      expect(hasServiceRole({ roles: [], isProxyAuthorized: true } as unknown as User, 'reader')).toBe(true);
    });

    it('denies a falsy user', () => {
      expect(hasServiceRole(null, 'reader')).toBe(false);
    });
  });

  describe('isAllowedUser', () => {
    it('still requires the roles for a proxy-authorized user', () => {
      const user = { tenantId, roles: [], isProxyAuthorized: true } as unknown as User;
      expect(isAllowedUser(user, tenantId, 'file-type-reader')).toBe(false);
    });
  });
});
