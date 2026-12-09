import type { User } from '@abgov/adsp-service-sdk';
import type { Request, RequestHandler, Response } from 'express';
import { TenantServiceRoles } from '../tenant';
import { requireCoreUser, requireTenantAdmin, requireTenantServiceAdmin } from './authentication';

describe('authentication', () => {
  const coreUser = (roles: string[]) => ({ id: 'core-user', isCore: true, roles }) as unknown as User;
  const tenantUser = (roles: string[]) =>
    ({
      id: 'tenant-user',
      isCore: false,
      tenantId: 'urn:ads:platform:tenant-service:v2:/tenants/test',
      roles,
    }) as unknown as User;

  async function run(handler: RequestHandler, user: User) {
    const res = { sendStatus: jest.fn() };
    const next = jest.fn();
    await handler({ user } as Request, res as unknown as Response, next);
    return { res, next };
  }

  describe('requireCoreUser', () => {
    it('lets a core user without any role through', async () => {
      const { res, next } = await run(requireCoreUser, coreUser([]));
      expect(next).toHaveBeenCalledTimes(1);
      expect(res.sendStatus).not.toHaveBeenCalled();
    });

    it('responds 401 to a tenant user, whatever their roles', async () => {
      const { res, next } = await run(
        requireCoreUser,
        tenantUser([TenantServiceRoles.TenantAdmin, TenantServiceRoles.TenantServiceAdmin]),
      );
      expect(res.sendStatus).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('requireTenantServiceAdmin', () => {
    it('lets a core tenant-service-admin through', async () => {
      const { next } = await run(requireTenantServiceAdmin, coreUser([TenantServiceRoles.TenantServiceAdmin]));
      expect(next).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a core user without the role', coreUser([])],
      ['a tenant user with the role', tenantUser([TenantServiceRoles.TenantServiceAdmin])],
    ])('responds 401 to %s', async (_case, user) => {
      const { res, next } = await run(requireTenantServiceAdmin, user);
      expect(res.sendStatus).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('requireTenantAdmin', () => {
    it('lets a tenant user with tenant-admin through', async () => {
      const { next } = await run(requireTenantAdmin, tenantUser([TenantServiceRoles.TenantAdmin]));
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('responds 401 to a tenant user without tenant-admin', async () => {
      const { res, next } = await run(requireTenantAdmin, tenantUser([]));
      expect(res.sendStatus).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    });
  });
});
