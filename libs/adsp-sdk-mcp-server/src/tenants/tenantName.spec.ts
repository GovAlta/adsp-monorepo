import { checkTenantName, tenantNameKey } from './tenantName';

describe('checkTenantName', () => {
  it.each([
    ['Child Care', 'Child Care'],
    ['  Child Care  ', 'Child Care'],
    ['a', 'a'],
    ['x'.repeat(50), 'x'.repeat(50)],
    ['Developer Tools', 'Developer Tools'],
    ['Protest', 'Protest'],
  ])('accepts %p as %p', (input, name) => {
    expect(checkTenantName(input)).toEqual({ ok: true, name });
  });

  it.each([
    [undefined, 'Give the tenant a name.'],
    [42, 'Give the tenant a name.'],
    ['', 'Give the tenant a name.'],
    ['   ', 'Give the tenant a name.'],
    ['x'.repeat(51), 'The name can be at most 50 characters long.'],
    ['Child  Care', 'Use letters and single spaces only.'],
    ['Child_Care', 'Use letters and single spaces only.'],
    ['Team 2', 'Use letters and single spaces only.'],
    ['Café', 'Use letters and single spaces only.'],
    ['<b>Bold</b>', 'Use letters and single spaces only.'],
  ])('rejects %p', (input, reason) => {
    expect(checkTenantName(input)).toEqual({ ok: false, reason });
  });

  it.each(['Dev', 'Child Care UAT', 'test tenant', 'My PROD Tenant'])(
    'rejects %p, which names an environment',
    (input) => {
      expect(checkTenantName(input)).toEqual({
        ok: false,
        reason:
          "Don't use Dev, UAT, Test or Prod as a word in the name; the environment is already part of the tenant.",
      });
    },
  );
});

describe('tenantNameKey', () => {
  it('is the same for names that differ only in case, as tenant-service treats them', () => {
    expect(tenantNameKey('Child Care')).toBe(tenantNameKey('child CARE'));
  });
});
