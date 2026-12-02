import { join } from 'path';
import {
  describeGaps,
  findCoverageGaps,
  findStaleExclusions,
  readServiceCoverageSources,
  serviceId,
  ServiceCoverageSources,
} from './serviceCoverage';

const WORKSPACE_ROOT = join(__dirname, '../../../..');

function sources(overrides: Partial<ServiceCoverageSources> = {}): ServiceCoverageSources {
  return {
    deployed: ['value-service', 'tenant-management-api'],
    bundled: [
      { app: 'value-service', urn: 'urn:ads:platform:value-service' },
      { app: 'tenant-management-api', urn: 'urn:ads:platform:tenant-service' },
    ],
    specs: ['value-service', 'tenant-management-api'],
    excluded: {},
    docs: ['value-service', 'tenant-service'],
    catalog: ['value-service', 'tenant-service'],
    swaggerApps: [],
    ...overrides,
  };
}

describe('deployed platform services', () => {
  // Fails when a service deployed from .openshift/managed has no bundled spec, docs/services/ guide or catalog entry,
  // unless scripts/api-services.json excludes it with a reason.
  it('each have a bundled spec, a docs/services/ guide and a catalog entry', () => {
    const gaps = findCoverageGaps(readServiceCoverageSources(WORKSPACE_ROOT));

    expect(describeGaps(gaps)).toBe('');
  });

  it('are excluded only while deployed or bundled, each with a reason', () => {
    const current = readServiceCoverageSources(WORKSPACE_ROOT);

    expect(findStaleExclusions(current)).toEqual([]);
    for (const reason of Object.values(current.excluded)) {
      expect(reason.trim()).not.toBe('');
    }
  });
});

describe('findCoverageGaps', () => {
  it('reports nothing when every deployed service is covered', () => {
    expect(findCoverageGaps(sources())).toEqual([]);
  });

  it('names a deployed service that is neither bundled nor excluded', () => {
    expect(findCoverageGaps(sources({ deployed: ['value-service', 'tenant-management-api', 'new-service'] }))).toEqual([
      { app: 'new-service', missing: ['entry in scripts/api-services.json (services or excluded)'] },
    ]);
  });

  it('names each missing piece, using the URN id for the guide and catalog', () => {
    expect(findCoverageGaps(sources({ specs: ['value-service'], docs: ['value-service'], catalog: [] }))).toEqual([
      {
        app: 'tenant-management-api',
        missing: [
          'bundled spec api-specs/tenant-management-api.json',
          'docs/services/tenant-service.md guide',
          'catalog entry tenant-service',
        ],
      },
      { app: 'value-service', missing: ['catalog entry value-service'] },
    ]);
  });

  it('skips a service excluded with a reason', () => {
    expect(
      findCoverageGaps(
        sources({
          deployed: ['value-service', 'tenant-management-api', 'form-gateway'],
          excluded: { 'form-gateway': 'x' },
        }),
      ),
    ).toEqual([]);
  });
});

describe('findStaleExclusions', () => {
  it('keeps an exclusion for an app with a swagger.config.js that is not deployed', () => {
    expect(
      findStaleExclusions(
        sources({ excluded: { 'dashboard-metrics': 'internal' }, swaggerApps: ['dashboard-metrics'] }),
      ),
    ).toEqual([]);
  });

  it('lists exclusions for services that are not deployed', () => {
    expect(findStaleExclusions(sources({ excluded: { 'old-service': 'gone', 'value-service': 'kept' } }))).toEqual([
      'old-service',
    ]);
  });
});

describe('serviceId', () => {
  it('takes the last URN segment', () => {
    expect(serviceId('urn:ads:platform:tenant-service')).toBe('tenant-service');
  });
});

describe('describeGaps', () => {
  it('lists one line per service', () => {
    expect(
      describeGaps([
        { app: 'a', missing: ['x', 'y'] },
        { app: 'b', missing: ['z'] },
      ]),
    ).toBe('a: missing x, y\nb: missing z');
  });
});
