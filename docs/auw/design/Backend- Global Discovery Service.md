# Backend: Global Discovery Service

**Parent:** ADSP Unified Workspace  ·  **Area:** Backend  ·  **Status:** DRAFT

# Purpose

The Global Discovery component answers the question: *"What tenants, services, roles and applications does this user have access to?"* It is the backbone of the Unified Workspace — without it, the portal cannot render the tenant cards, service chips, role badges or application links.

This is **not a new database or index**. It is a read-through aggregation layer that calls existing ADSP services — primarily `tenant-service` and `directory-service` — caches the results, normalizes the shape, and exposes a clean API for the frontend.

## Data Sources

| Data | Source Service | API Call | Cache TTL |
| --- | --- | --- | --- |
| Tenant list (all) | tenant-service | `GET /tenant/v2/tenants` (platform account) | 5 min (Redis) |
| User's accessible tenants + roles | tenant-service | `GET /tenant/v2/tenants?userId={sub}` | 2 min (Redis, keyed by user sub) |
| Service registrations per tenant | configuration-service | `GET /configuration/v2/serviceOptions` (platform account) | 15 min (Redis) |
| Service URL mappings | directory-service | `GET /directory/v2/namespaces/platform/entries` | 15 min (Redis) |
| Applications per tenant | configuration-service | `GET /configuration/v2/configuration/platform/tenant-service` | 10 min (Redis) |
| Realm metadata (for SSO links) | Keycloak (via tenant-service) | Included in tenant-service response | 5 min |

## Discovery API Design

### GET /api/session

Returns the full workspace context for the current user. Called once on app load; drives shell selection and initial render.

```typescript

interface SessionResponse {
  authenticated: boolean;
  user?: { sub: string; email: string; name: string };
  platformRoles: string[];        // e.g. ['platform:operator', 'platform:metrics-reader']
  tenants: TenantSummary[];       // empty if no accessible tenants
  shell: 'public' | 'authenticated' | 'operator'; // resolved shell mode
}

interface TenantSummary {
  id: string;                     // tenant URN
  name: string;
  realm: string;                  // Keycloak realm name
  status: 'active' | 'inactive';
  roles: string[];                // user's roles in this tenant
  serviceCount: number;
  openUrl: string;                // SSO-aware URL to open this tenant in TMW
}
```

### GET /api/tenants

Full tenant listing with services and applications. Operator role returns all tenants; user token returns only accessible tenants. Supports search, status filter, service filter, and pagination.

```typescript

// Query: ?search=name&status=active&service=form-service&page=1&pageSize=25
interface TenantListResponse {
  tenants: TenantDetail[];
  total: number; page: number; pageSize: number;
}

interface TenantDetail extends TenantSummary {
  services: ServiceRef[];        // services used by this tenant
  applications: AppRef[];        // registered applications
  createdAt: string;
  lastActivityAt?: string;       // derived from metrics; may be absent
}

interface ServiceRef {
  serviceId: string;             // e.g. urn:ads:platform:form-service:v1
  name: string;                  // 'Form Service'
  url: string;                   // resolved from directory-service
  adminUrl?: string;             // admin UI URL if available
}
```

### GET /api/discovery/services

All ADSP platform services with metadata and per-service adoption counts. Used to populate the Services view and the Service Adoption Matrix.

```typescript

interface PlatformService {
  id: string;                    // urn:ads:platform:form-service:v1
  name: string;                  // 'Form Service'
  description: string;
  documentationUrl?: string;
  currentVersion: string;
  url: string;                   // resolved from directory-service
  adoptedByTenants: number;      // count of tenants using this service
  adoptionPercent: number;       // adoptedByTenants / totalTenants * 100
  tags: string[];                // e.g. ['forms', 'submissions', 'workflow']
}
```

## Implementation: Tenants Module

```typescript

// apps/unified-workspace-service/src/tenants/router.ts
export function createTenantRouter(repository: TenantRepository): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const { user } = req;
      const isOperator = user?.roles?.includes('platform:operator');

      const tenants = isOperator
        ? await repository.getAllTenants()          // Redis-cached, platform account
        : await repository.getUserTenants(user.sub); // Redis-cached by user sub

      res.json({ tenants, total: tenants.length });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/services', async (req, res, next) => {
    try {
      const { user } = req;
      const { id } = req.params;
      const hasAccess = await repository.userHasTenantAccess(user.sub, id);
      if (!hasAccess && !user?.roles?.includes('platform:operator')) {
        return res.status(403).json({ error: 'Insufficient access to tenant' });
      }
      const services = await repository.getTenantServices(id);
      res.json({ services });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
```

## Caching Implementation

```typescript

export class TenantRepository {
  constructor(
    private redis: Redis,
    private tenantService: TenantServiceClient,
    private directoryService: ServiceDirectory
  ) {}

  async getAllTenants(): Promise<TenantDetail[]> {
    const cacheKey = 'uw:tenants:all';
    const cached = await this.redis.get(cacheKey);
    if (cached) return JSON.parse(cached);

    const tenants = await this.tenantService.getTenants(); // platform account
    const enriched = await this.enrichWithServices(tenants);
    await this.redis.setex(cacheKey, 300, JSON.stringify(enriched)); // 5 min TTL
    return enriched;
  }

  async getUserTenants(userSub: string): Promise<TenantSummary[]> {
    const cacheKey = `uw:tenants:user:${userSub}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) return JSON.parse(cached);

    const tenants = await this.tenantService.getTenantsByUser(userSub);
    const summaries = tenants.map(t => this.toSummary(t));
    await this.redis.setex(cacheKey, 120, JSON.stringify(summaries)); // 2 min TTL
    return summaries;
  }

  private async enrichWithServices(tenants: Tenant[]): Promise<TenantDetail[]> {
    // Limit concurrency to avoid overwhelming configuration-service
    const chunks = chunk(tenants, 5);
    const results: TenantDetail[] = [];
    for (const ch of chunks) {
      const enriched = await Promise.all(ch.map(t => this.enrichOne(t)));
      results.push(...enriched);
    }
    return results;
  }
}
```

## Service Adoption Matrix Algorithm

The Service Adoption Matrix (which services each tenant uses) is computed by cross-referencing configuration-service registrations against the full tenant list:

1. Fetch all tenants (cached)
2. Fetch all platform service IDs from directory-service (cached)
3. For each service, fetch which tenants have registered it in configuration-service (cached 15 min)
4. Build a 2D matrix: `tenantId × serviceId → boolean`
5. Compute per-service adoption rates: `count(registered tenants) / count(all tenants)`

## Suggested Stories

| Story | Points | Notes |
| --- | --- | --- |
| Implement `TenantRepository` with Redis caching and tenant-service integration | 5 | Core discovery module |
| Implement `GET /api/session` endpoint with shell resolution logic | 5 | Drives entire shell switcher |
| Implement `GET /api/tenants` with operator vs. user-scoped filtering | 3 |  |
| Implement `GET /api/tenants/:id/services` with access check | 3 |  |
| Implement `GET /api/discovery/services` with adoption metrics | 3 | Requires cross-referencing config-service and tenant list |
| Implement SSO drill-down URL generation (getTenantOpenUrl) | 2 | Dependent on cross-realm SSO spike |
| Write unit tests for TenantRepository (mock Redis + tenant-service) | 3 |  |
| Write integration tests for all discovery endpoints | 3 |  |
