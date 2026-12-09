import { hasNoTenantsLeft, tenantCount } from './creationLimit';

describe('tenantCount', () => {
  it.each([
    [0, '0 tenants'],
    [1, '1 tenant'],
    [2, '2 tenants'],
  ])('says %p as %p', (count, text) => {
    expect(tenantCount(count)).toBe(text);
  });
});

describe('hasNoTenantsLeft', () => {
  it('is true once none remain', () => {
    expect(hasNoTenantsLeft({ limit: 1, used: 1, remaining: 0 })).toBe(true);
  });

  it.each([
    ['tenants remain', { limit: 2, used: 1, remaining: 1 }],
    ['there is no limit, for a tenant-service-admin', { limit: null, used: 4, remaining: null }],
    ['the limit is unknown', undefined],
  ])('is false when %s', (_, limit) => {
    expect(hasNoTenantsLeft(limit)).toBe(false);
  });
});
