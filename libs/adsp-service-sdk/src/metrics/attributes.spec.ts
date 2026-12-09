import { AdspId } from '../utils';
import { formatTenantAttribute, requireTenantMetricLabel, toTenantMetricLabel } from './attributes';

const urn = 'urn:ads:platform:tenant-service:v2:/tenants/64d4eef5abc788a358dece8c';
const id = '64d4eef5abc788a358dece8c';

describe('toTenantMetricLabel', () => {
  it('can get the bare id from an AdspId', () => {
    expect(toTenantMetricLabel(AdspId.parse(urn))).toBe(id);
  });

  it('can get the bare id from a urn string', () => {
    expect(toTenantMetricLabel(urn)).toBe(id);
  });

  it('can keep a bare id', () => {
    expect(toTenantMetricLabel(id)).toBe(id);
  });

  it.each([undefined, null, '', 'urn:ads:platform:tenant-service:v2:/tenants/'])(
    'can return undefined without throwing for %p',
    (value) => {
      expect(toTenantMetricLabel(value)).toBeUndefined();
    },
  );

  it('can return a value with unexpected characters verbatim without throwing', () => {
    expect(toTenantMetricLabel('urn:ads:platform:tenant-service:v2:/tenants/bad id(1)')).toBe('bad id(1)');
  });

  it('can match the id in the HTTP metric tenant attribute', () => {
    expect(formatTenantAttribute(urn, 'Wildfire')).toBe(`Wildfire ${toTenantMetricLabel(urn)}`);
  });
});

describe('requireTenantMetricLabel', () => {
  it('can get the bare id from an AdspId, a urn string and a bare id', () => {
    expect(requireTenantMetricLabel(AdspId.parse(urn))).toBe(id);
    expect(requireTenantMetricLabel(urn)).toBe(id);
    expect(requireTenantMetricLabel(id)).toBe(id);
  });

  it.each([undefined, null, '', 'urn:ads:platform:tenant-service:v2:/tenants/'])('can throw for %p', (value) => {
    expect(() => requireTenantMetricLabel(value)).toThrow('Tenant ID cannot be used as a metric label value.');
  });

  it.each(['bad id', 'id"} or vector(1)', 'id.*', 'urn:ads:platform', 'a'.repeat(101)])(
    'can throw for a value that is not a safe label value: %p',
    (value) => {
      expect(() => requireTenantMetricLabel(value)).toThrow('Tenant ID cannot be used as a metric label value.');
    },
  );
});

describe('formatTenantAttribute', () => {
  it('can combine the name and tenant id', () => {
    expect(formatTenantAttribute(urn, 'Wildfire')).toBe(`Wildfire ${id}`);
  });

  it('can keep the value free of regex metacharacters', () => {
    // Grafana's ${var:regex} formatter escapes these and PromQL rejects the escapes.
    expect(formatTenantAttribute(urn, 'Wildfire')).not.toMatch(/[\\/(){}[\]^$*+?|]/);
  });

  it('can fall back to the tenant id when there is no name', () => {
    expect(formatTenantAttribute(urn, undefined)).toBe(id);
  });

  it('can fall back to the name when there is no id', () => {
    expect(formatTenantAttribute(undefined, 'Wildfire')).toBe('Wildfire');
  });

  it('can handle an id that is not a urn', () => {
    expect(formatTenantAttribute('plain-id', 'Wildfire')).toBe('Wildfire plain-id');
  });

  it('can return undefined when there is no tenant context', () => {
    expect(formatTenantAttribute(undefined, undefined)).toBeUndefined();
  });
});
