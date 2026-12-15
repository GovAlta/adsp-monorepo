import {
  ApplicationRegistration,
  compareEndpointSpecificity,
  CORE_REGISTERING_TENANT,
  PermissionCatalogue,
  PermissionEndpoint,
} from '@core-services/permission-catalogue';

export interface RegistrationMatch {
  tenant: ApplicationRegistration[];
  core: ApplicationRegistration[];
}

export type PermissionMatch = { kind: 'none' } | { kind: 'ambiguous' } | { kind: 'found'; permissionId: string };

export interface Lookups {
  findRegistrations(tenantId: string, clientId: string): RegistrationMatch;
  // path has no query string.
  findPermission(method: string, path: string): PermissionMatch;
}

interface IndexedEndpoint {
  endpoint: PermissionEndpoint;
  segments: string[];
  permissionId: string;
}

const segmentsOf = (path: string) => path.split('/').slice(1);
const isParameter = (segment: string) => segment.startsWith(':');

// As Express routes: only the endpoint's segments can be parameters, a parameter needs a non-empty segment, and
// literal segments compare without case.
function matchesRequest({ segments }: IndexedEndpoint, requestSegments: string[]): boolean {
  return (
    segments.length === requestSegments.length &&
    segments.every((segment, index) =>
      isParameter(segment)
        ? requestSegments[index].length > 0
        : segment.toLowerCase() === requestSegments[index].toLowerCase(),
    )
  );
}

function addTo(index: Map<string, ApplicationRegistration[]>, key: string, registration: ApplicationRegistration) {
  index.set(key, [...(index.get(key) ?? []), registration]);
}

export function createLookups(registrations: ApplicationRegistration[], catalogue: PermissionCatalogue): Lookups {
  const tenantRegistrations = new Map<string, ApplicationRegistration[]>();
  const coreRegistrations = new Map<string, ApplicationRegistration[]>();
  for (const registration of registrations) {
    if (registration.registeringTenantId === CORE_REGISTERING_TENANT) {
      addTo(coreRegistrations, registration.clientId, registration);
    } else {
      addTo(tenantRegistrations, `${registration.registeringTenantId}|${registration.clientId}`, registration);
    }
  }

  const endpointsByMethod = new Map<string, IndexedEndpoint[]>();
  for (const { id, endpoints } of catalogue.permissions) {
    for (const endpoint of endpoints) {
      const indexed = { endpoint, segments: segmentsOf(endpoint.path), permissionId: id };
      endpointsByMethod.set(endpoint.method, [...(endpointsByMethod.get(endpoint.method) ?? []), indexed]);
    }
  }

  return {
    findRegistrations: (tenantId, clientId) => ({
      tenant: tenantRegistrations.get(`${tenantId}|${clientId}`) ?? [],
      core: coreRegistrations.get(clientId) ?? [],
    }),
    findPermission: (method, path) => {
      const requestMethod = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
      const requestPath = path.length > 1 && path.endsWith('/') ? path.substring(0, path.length - 1) : path;
      const requestSegments = segmentsOf(requestPath);
      const matches = (endpointsByMethod.get(requestMethod) ?? [])
        .filter((indexed) => matchesRequest(indexed, requestSegments))
        .sort((a, b) => compareEndpointSpecificity(a.endpoint, b.endpoint));
      const [best] = matches;

      if (!best) {
        return { kind: 'none' };
      }
      const tied = matches.filter((match) => compareEndpointSpecificity(best.endpoint, match.endpoint) === 0);
      if (tied.some((match) => match.permissionId !== best.permissionId)) {
        return { kind: 'ambiguous' };
      }
      return { kind: 'found', permissionId: best.permissionId };
    },
  };
}
