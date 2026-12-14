import type { ApplicationRegistration } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { Parsed, parseCatalogue, parseRegistry } from './validation';

const errorsOf = <T>(parsed: Parsed<T>): string[] => ('errors' in parsed ? parsed.errors : []);

const registration = (): ApplicationRegistration => ({
  registeringTenantId: 'urn:ads:platform:tenant-service:v2:/tenants/t1',
  tenantScope: { type: 'selected', tenantIds: ['urn:ads:platform:tenant-service:v2:/tenants/t1'] },
  clientId: 'forms-app',
  enabled: true,
  roles: { clerk: ['forms.read'] },
});

describe('parseRegistry', () => {
  it("parseRegistry accepts the endpoint's revision field", () => {
    const parsed = parseRegistry({ revision: 3, registrations: [registration()] });

    expect(parsed.ok).toBe(true);
    expect(parsed.ok && parsed.value.revision).toBe(3);
    expect(parsed.ok && parsed.value.registrations).toHaveLength(1);
  });

  it('parseRegistry accepts a null revision', () => {
    expect(parseRegistry({ revision: null, registrations: [] }).ok).toBe(true);
  });

  it('parseRegistry rejects a registration that breaks the schema', () => {
    const parsed = parseRegistry({ revision: 1, registrations: [{ clientId: 'x' }] });

    expect(parsed.ok).toBe(false);
    expect(errorsOf(parsed).length).toBeGreaterThan(0);
  });

  it('parseRegistry rejects a body that is not an object', () => {
    expect(parseRegistry(null).ok).toBe(false);
    expect(parseRegistry([]).ok).toBe(false);
  });
});

describe('parseCatalogue', () => {
  it('parseCatalogue accepts a valid catalogue', () => {
    const parsed = parseCatalogue(formCatalogue());

    expect(parsed).toEqual({ ok: true, value: formCatalogue() });
  });

  it('parseCatalogue reports no catalogue as an empty catalogue', () => {
    expect(parseCatalogue(undefined)).toEqual({ ok: true, value: { groups: [], permissions: [] } });
  });

  it('parseCatalogue rejects an invalid catalogue', () => {
    const catalogue = formCatalogue();
    catalogue.permissions[0].endpoints.push({ method: 'GET', path: 'files' });

    const parsed = parseCatalogue(catalogue);

    expect(parsed.ok).toBe(false);
    expect(errorsOf(parsed).some((error) => error.includes("Path 'files' must start with /"))).toBe(true);
  });
});
