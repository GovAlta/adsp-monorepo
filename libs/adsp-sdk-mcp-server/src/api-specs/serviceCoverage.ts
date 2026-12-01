import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';

export interface BundledService {
  app: string;
  urn: string;
}

export interface ServiceCoverageSources {
  /** Backend apps deployed to the platform, by app name. */
  deployed: string[];
  /** Services listed for bundling in scripts/api-services.json. */
  bundled: BundledService[];
  /** Apps with a generated spec in api-specs/. */
  specs: string[];
  /** Apps left out on purpose, with the reason. */
  excluded: Record<string, string>;
  /** Service ids with a guide in docs/services/. */
  docs: string[];
  /** Service ids in the find_adsp_services catalog (assets/capabilities.json). */
  catalog: string[];
  /** Apps with a swagger.config.js, which scripts/api-specs.mjs also checks against the exclusions. */
  swaggerApps: string[];
}

export interface ServiceCoverageGap {
  app: string;
  missing: string[];
}

/** Deployment manifests for frontends end in -app or -webapp; everything else in .openshift/managed is a backend. */
const FRONTEND_PATTERN = /-(web)?app$/;

/** The service id used by the docs and catalog is the last segment of its URN (urn:ads:platform:<id>). */
export function serviceId(urn: string): string {
  return urn.slice(urn.lastIndexOf(':') + 1);
}

/** Lists the deployed platform services that are missing a bundled spec, a docs/services/ guide or a catalog entry. */
export function findCoverageGaps({
  deployed,
  bundled,
  specs,
  excluded,
  docs,
  catalog,
}: ServiceCoverageSources): ServiceCoverageGap[] {
  const specSet = new Set(specs);
  const bundledByApp = new Map(bundled.map((service) => [service.app, service]));
  const docSet = new Set(docs);
  const catalogSet = new Set(catalog);

  const gaps: ServiceCoverageGap[] = [];
  for (const app of [...deployed].sort()) {
    if (excluded[app]) {
      continue;
    }
    const service = bundledByApp.get(app);
    if (!service) {
      gaps.push({ app, missing: ['entry in scripts/api-services.json (services or excluded)'] });
      continue;
    }
    const id = serviceId(service.urn);
    const missing = [
      ...(specSet.has(app) ? [] : [`bundled spec api-specs/${app}.json`]),
      ...(docSet.has(id) ? [] : [`docs/services/${id}.md guide`]),
      ...(catalogSet.has(id) ? [] : [`catalog entry ${id}`]),
    ];
    if (missing.length > 0) {
      gaps.push({ app, missing });
    }
  }
  return gaps;
}

/** Exclusions that match neither a deployed service nor an app with a swagger.config.js, so they can be removed. */
export function findStaleExclusions({ deployed, excluded, swaggerApps }: ServiceCoverageSources): string[] {
  const used = new Set([...deployed, ...swaggerApps]);
  return Object.keys(excluded)
    .filter((app) => !used.has(app))
    .sort();
}

/** Reads the coverage sources from the workspace. */
export function readServiceCoverageSources(workspaceRoot: string): ServiceCoverageSources {
  const libRoot = join(workspaceRoot, 'libs/adsp-sdk-mcp-server');
  const services = JSON.parse(readFileSync(join(libRoot, 'scripts/api-services.json'), 'utf8'));
  const capabilities = JSON.parse(readFileSync(join(libRoot, 'assets/capabilities.json'), 'utf8'));

  const deployed = readdirSync(join(workspaceRoot, '.openshift/managed'))
    .filter((file) => file.endsWith('.yml'))
    .map((file) => file.slice(0, -'.yml'.length))
    .filter((app) => !FRONTEND_PATTERN.test(app));

  const docs = readdirSync(join(workspaceRoot, 'docs/services'))
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.slice(0, -'.md'.length));

  const bundled: BundledService[] = services.services;
  const specs = bundled.map(({ app }) => app).filter((app) => existsSync(join(libRoot, 'api-specs', `${app}.json`)));

  const swaggerApps = readdirSync(join(workspaceRoot, 'apps')).filter((app) =>
    existsSync(join(workspaceRoot, 'apps', app, 'swagger.config.js')),
  );

  return {
    deployed,
    bundled,
    specs,
    excluded: services.excluded,
    docs,
    catalog: capabilities.services.map(({ id }: { id: string }) => id),
    swaggerApps,
  };
}

export function describeGaps(gaps: ServiceCoverageGap[]): string {
  return gaps.map(({ app, missing }) => `${app}: missing ${missing.join(', ')}`).join('\n');
}
