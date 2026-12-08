import { adspId } from '@abgov/adsp-service-sdk';
import { Request } from 'express';

import { UserSessionData } from '../token/types';
import { getCoreTokenSet, getTokenSet, getTokenSets, removeTokenSet, saveTokenSet } from './session';

describe('multi-tenant session token sets', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const otherTenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/other`;
  const tokenSet = (id: typeof tenantId, accessToken = 'access') =>
    ({ id: 'tester', tenantId: id, accessToken, roles: [] }) as unknown as UserSessionData;

  const createRequest = () => ({ session: {} }) as unknown as Request;

  it('can keep a token set per tenant', () => {
    const req = createRequest();

    saveTokenSet(req, tokenSet(tenantId));
    saveTokenSet(req, tokenSet(otherTenantId));

    expect(getTokenSets(req).map(({ tenantId }) => tenantId.toString())).toEqual([
      tenantId.toString(),
      otherTenantId.toString(),
    ]);
    const other = getTokenSet(req, otherTenantId);
    expect(other?.tenantId.toString()).toBe(otherTenantId.toString());
    expect(other?.accessToken).toBe('access');
  });

  it("can replace a tenant's token set and keep the others", () => {
    const req = createRequest();
    saveTokenSet(req, tokenSet(tenantId));
    saveTokenSet(req, tokenSet(otherTenantId));

    saveTokenSet(req, tokenSet(tenantId, 'new-access'));

    expect(getTokenSets(req)).toHaveLength(2);
    expect(getTokenSet(req, tenantId)?.accessToken).toBe('new-access');
  });

  it("can remove a tenant's token set and keep the others", () => {
    const req = createRequest();
    saveTokenSet(req, tokenSet(tenantId));
    saveTokenSet(req, tokenSet(otherTenantId));

    removeTokenSet(req, tenantId);

    expect(getTokenSet(req, tenantId)).toBeUndefined();
    expect(getTokenSet(req, otherTenantId)).toBeTruthy();
  });

  it('can return no token sets without a session', () => {
    expect(getTokenSets({} as Request)).toEqual([]);
  });

  it("can get the core realm's token set, if the user signed in to it", () => {
    const req = createRequest();
    saveTokenSet(req, tokenSet(tenantId));
    expect(getCoreTokenSet(req)).toBeUndefined();

    saveTokenSet(req, { ...tokenSet(otherTenantId), isCore: true });

    expect(getCoreTokenSet(req)?.tenantId.toString()).toBe(otherTenantId.toString());
  });
});
