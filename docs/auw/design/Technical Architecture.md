# Technical Architecture

**Parent:** ADSP Unified Workspace  ·  **Area:** Architecture  ·  **Status:** DRAFT

# System Overview

ADSP Unified Workspace is an **aggregation and navigation layer** built above ADSP's existing microservices. It introduces minimal new services while composing existing capabilities — tenant-service, configuration-service, event-service, subscription-manager, feedback-service, and Value Service — into a coherent cross-tenant view.

The architecture follows the same patterns as other ADSP services: `adsp-service-sdk`, Keycloak JWT, Nx monorepo, Node.js/Express backend, React frontend. The key new capability is a **platform-scoped security boundary**: a set of roles and middleware that allow authorized operators to query across tenants without exposing one tenant's data to another.

## High-Level Component Diagram

```text

Browser (React SPA)
 ├── Public Shell         ├── My ADSP Shell        ├── Operator Shell
 └────────────────────────────────────────────────┘
                              │
                     Bearer token (GoA OIDC)
                              │
                unified-workspace-service  (NEW)
                 ├── /api/session          (resolve user tenants + roles)
                 ├── /api/tenants          (operator: all; user: own)
                 ├── /api/metrics/*        (platform:metrics-reader role)
                 ├── /api/audit            (platform:audit-reader role)
                 └── /api/subscriptions, /api/feedback
                              │
       ┌──────────────────────┼──────────────────────┐
       │                      │                      │
  tenant-service         value-service         event-service
  (Keycloak realms,     (TimescaleDB agg,     notification-service
   user roles)          platform metrics)     feedback-service
       │                      │
  Keycloak             TimescaleDB
  (all realms)         (continuous aggregates)
```

## Service Boundaries and Responsibilities

| Service | Role in Unified Workspace | New Capability Required |
| --- | --- | --- |
| **tenant-service** | Source of truth for tenant registry, realm mapping, roles per tenant | No — existing APIs used |
| **value-service** | Service usage metrics with historical data via TimescaleDB | Yes — platform-scoped metric query endpoint + `platform:metrics-reader` role |
| **notification-service** | Subscription management (read and cross-tenant listing) | Partial — platform-level subscription listing |
| **event-service** | Audit log (tenant-scoped for users; cross-tenant for operators) | Yes — platform-scoped event query + `platform:audit-reader` role |
| **feedback-service** | Feedback submissions read and displayed cross-tenant | Yes — `platform:feedback-reader` role |
| **directory-service** | Service URL lookup (existing role) | No |
| **push-service** | WebSocket push to workspace UI for real-time updates | Minimal — platform-scoped topic for operator notifications |
| **unified-workspace-service** | Aggregation, caching, role normalization, portal API, BFF | New service entirely |

## Data Flow: Authenticated User Opening Workspace

```text

1. User opens https://adsp.alberta.ca
2. Browser → GET /api/session  (no token: 401 returns public shell config)
3. User clicks "Sign In" → redirect to GoA OIDC (mySelf / Azure AD B2C / IDIR)
4. OIDC callback → access token for workspace-service Keycloak client
5. Browser → GET /api/session  (Bearer token)
   workspace-service calls tenant-service with platform account:
     GET /tenant/v2/tenants?userId={sub}
   Returns list of tenants + per-tenant roles extracted from token claims
6. Browser renders "My ADSP" shell with tenant cards
7. User clicks "Open Tenant" for tenant X:
   - workspace-service generates SSO hint URL for realm X
   - redirect to TMW at realm X using existing GoA session (cross-realm SSO)
```

## Data Flow: Operator Requesting Platform Metrics

```text

1. Operator (platform:metrics-reader) opens Reports view
2. Browser → GET /api/metrics/platform?interval=30d&services=form,pdf,file
3. workspace-service validates token: platform:metrics-reader claim present
4. workspace-service → value-service (service account token, platform context):
     GET /value/v1/platform/values/service-usage/metrics?interval=30d
   value-service hits TimescaleDB pre-computed aggregate:
     SELECT tenant_id, service, initiated, succeeded, failure_events
     FROM daily_service_rollup
     WHERE day >= NOW() - INTERVAL '30 days'
5. workspace-service: aggregates to 30d totals, computes adoption %, sparklines
6. Response cached in Redis (TTL 5m)
7. Browser renders service usage table + sparklines
```

## Frontend Application Structure

```text

apps/
  unified-workspace-app/        (React SPA)
    src/app/
      Shell.tsx                 # Role-aware shell switcher
      shells/
        PublicShell.tsx
        AuthenticatedShell.tsx
        OperatorShell.tsx
      views/
        Overview.tsx  MyTenants.tsx  Services.tsx  Subscriptions.tsx
        AuditLog.tsx  Reports.tsx    Feedback.tsx  PlatformAdmin.tsx
      components/
        TenantCard.tsx  ServiceChip.tsx  MetricsSparkline.tsx  RoleBadge.tsx
      hooks/
        useSession.ts   useTenants.ts   useMetrics.ts

  unified-workspace-service/    (Node.js / Express BFF)
    src/
      tenants/     metrics/     audit/     subscriptions/     feedback/
```

## Caching Strategy

| Data Type | Cache Layer | TTL | Invalidation |
| --- | --- | --- | --- |
| Tenant list (operator view) | Redis (service-side) | 5 min | TTL expiry or webhook |
| Tenant list (user-scoped) | React Query (browser) | 2 min | Refetch on tab focus |
| Service registrations per tenant | Redis (service-side) | 15 min | TTL — config changes are infrequent |
| Platform metrics (30d aggregates) | Redis (service-side) | 5 min | TTL — from pre-aggregated data |
| Tenant metrics (per-user) | React Query (browser) | 5 min | Refetch on tab focus |
| Audit events | No cache | n/a | Always live — audit data must be fresh |
| Subscription list | React Query (browser) | 2 min | Invalidated on mutation |

## API Contract Summary

| Endpoint | Method | Role Required | Returns |
| --- | --- | --- | --- |
| `/api/session` | GET | Optional | Shell config, tenants, roles |
| `/api/tenants` | GET | `platform:operator` (or self) | All tenants / user's tenants |
| `/api/tenants/:id/services` | GET | Tenant access | Services for one tenant |
| `/api/metrics/platform` | GET | `platform:metrics-reader` | Cross-tenant service metrics |
| `/api/metrics/tenant/:id` | GET | Tenant access | Metrics for one tenant |
| `/api/audit` | GET | `platform:audit-reader` | Cross-tenant audit events |
| `/api/subscriptions` | GET | User token | All user's subscriptions |
| `/api/feedback` | GET | `platform:feedback-reader` | Feedback submissions |

## Key Architecture Principles

## Technology Decisions

| Decision | Choice | Rationale |
| --- | --- | --- |
| Backend framework | Node.js / Express (TypeScript) | Consistent with all ADSP Node services; reuses `adsp-service-sdk` |
| Frontend framework | React + TypeScript | Consistent with all ADSP React apps; reuses `app-common` |
| Server-side cache | Redis | Already available in ADSP platform |
| Client-side state | TanStack Query (React Query) | Handles loading/error/cache states; sufficient for read-heavy UI |
| Auth model | Keycloak OIDC; platform service account | Existing GoA identity patterns |
| Monorepo location | `apps/unified-workspace-service` + `apps/unified-workspace-app` | Standard ADSP monorepo structure |
