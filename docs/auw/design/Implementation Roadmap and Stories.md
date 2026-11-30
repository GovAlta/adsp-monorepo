# Implementation Roadmap and Stories

**Parent:** ADSP Unified Workspace  ·  **Area:** Planning  ·  **Status:** DRAFT  ·  **Review Date:** December 1, 2026

# Overview

This page consolidates all suggested Jira stories across the Unified Workspace sub-pages into a single phased delivery plan. Total estimated effort is approximately **115–130 story points** across 4 phases. At typical velocity (2 sprints per phase), this represents approximately 6–8 months of work for one pod.

## Phased Delivery Plan

| Phase | Name | Goal | Stories (est. SP) | Key Deliverable |
| --- | --- | --- | --- | --- |
| **1** | Foundation | Auth, project setup, discovery API, public shell | \~35 SP | Working app: users can sign in, see their tenant list, open a tenant via SSO link |
| **2** | Core Experience | Full authenticated shell: tenants, services, subscriptions, audit, feedback | \~35 SP | Authenticated users can explore tenants, services, subscriptions and audit log |
| **3** | Reporting | TimescaleDB pipeline, platform metrics, Reports view | \~35 SP | Operators can view service adoption, trends and tenant-level analytics |
| **4** | Production Hardening | Security, accessibility, mobile, operator admin, public shell | \~25 SP | Production-ready: passes security review, WCAG 2.1 AA, rate limits, circuit breakers |

## Phase 1 — Foundation (\~35 SP)

### Project Setup

| Story | SP | Owner Area | Acceptance Criteria |
| --- | --- | --- | --- |
| Generate `unified-workspace-service` Nx project using ADSP service generator | 2 | Backend | Project builds and passes lint; registers with directory-service on startup |
| Generate `unified-workspace-app` Nx React project with Alberta DS 2.0 tokens | 3 | Frontend | App serves; Alberta blue/navy tokens applied; Inter font loaded; skeleton shell switcher renders |
| Set up Keycloak client for unified-workspace-service (platform realm) | 2 | Identity | Client configured in GoA Keycloak; client credentials available as env vars |

### Identity and Auth

| Story | SP | Owner Area | Acceptance Criteria |
| --- | --- | --- | --- |
| Define and provision canonical platform-level Keycloak roles (`platform:operator`, `platform:metrics-reader`, `platform:audit-reader`, `platform:feedback-reader`) | 3 | Identity | Roles exist in GoA Keycloak; can be assigned to users and service accounts |
| Implement platform role middleware for workspace-service | 3 | Backend | Requests missing required role return 403; unit tests for each role; access attempts logged |
| Implement `/api/session` endpoint: resolve tenants + roles from token | 5 | Backend | Returns correct shell type, platform roles, and tenant list for test users; unauthenticated returns public shell config |
| Spike: Validate cross-realm SSO flow with Keycloak kc\_idp\_hint | 2 | Identity | Output: decision document — confirmed SSO works or fallback approach specified |

### Discovery API

| Story | SP | Owner Area | Acceptance Criteria |
| --- | --- | --- | --- |
| Implement `TenantRepository` with Redis caching and tenant-service integration | 5 | Backend | getAllTenants() returns all tenants with 5-min Redis cache; getUserTenants(sub) returns correct tenant list; cache keys use `uw:` prefix |
| Implement `GET /api/tenants` with operator vs. user-scoped filtering | 3 | Backend | Operator gets all tenants; non-operator gets own tenants only; 403 if no token; supports search and pagination |
| Implement `GET /api/tenants/:id/services` with tenant access check | 3 | Backend | Returns services for authorized tenant; 403 if user lacks access; operator always authorized |
| Implement SSO drill-down URL generation (getTenantOpenUrl) | 2 | Backend | Returns valid Keycloak authorize URL; tested against dev Keycloak |

### Frontend Foundation

| Story | SP | Owner Area | Acceptance Criteria |
| --- | --- | --- | --- |
| Implement SessionContext and useSession hook; wire to /api/session | 5 | Frontend | Shell.tsx correctly renders Public/Authenticated/Operator shell based on session; loading and error states handled |
| Build TenantCard, ServiceChip, RoleBadge, StatTile components | 5 | Frontend | Components render with Alberta DS 2.0 styles; unit tests with React Testing Library; both light and dark theme correct |

## Phase 2 — Core Experience (\~35 SP)

| Story | SP | Owner Area |
| --- | --- | --- |
| Build Overview Dashboard view (greeting, stat tiles, tenant cards, activity feed, platform status) | 5 | Frontend |
| Build My Tenants view (searchable table, SSO links, pagination) | 5 | Frontend |
| Build Services view (platform service catalogue with adoption indicators) | 3 | Frontend |
| Implement `GET /api/discovery/services` with adoption metrics | 3 | Backend |
| Implement subscriptions listing endpoint `GET /api/subscriptions` | 3 | Backend |
| Build Subscriptions view (cross-tenant listing) | 3 | Frontend |
| Implement cross-tenant audit log endpoint `GET /api/audit` (platform:audit-reader) | 3 | Backend |
| Build Audit Log view (tenant-scoped; cross-tenant for operators) | 3 | Frontend |
| Implement feedback listing endpoint `GET /api/feedback` (platform:feedback-reader) | 3 | Backend |
| Build Feedback view (cross-tenant, with ratings and triage status) | 3 | Frontend |
| Write unit tests for all Phase 2 backend modules | 3 | Backend |
| Write integration tests for all Phase 2 API endpoints | 3 | Backend |

## Phase 3 — Reporting (\~35 SP)

| Story | SP | Owner Area |
| --- | --- | --- |
| Provision TimescaleDB in ADSP platform (or confirm existing instance) | 2 | Infrastructure |
| Create `service_usage` hypertable and `hourly_service_rollup` continuous aggregate | 3 | Backend (Value Service) |
| Create `daily_service_rollup` table and nightly rollup job (OpenShift CronJob) | 5 | Backend |
| Instrument form-service to emit standardized service\_usage events (establishes pattern) | 3 | Backend (form-service) |
| Instrument pdf-service, file-service, notification-service with service\_usage events | 5 | Backend (each service) |
| Implement platform metric query API on Value Service (platform:metrics-reader role gate) | 8 | Backend (Value Service) |
| Implement workspace-service metrics proxy `/api/metrics/platform` | 3 | Backend |
| Build Reports view: Tenant Analytics tab | 5 | Frontend |
| Build Reports view: Platform Analytics tab (operator-only, with sparklines) | 5 | Frontend |
| Write unit tests for rollup job (edge cases: missing data, re-runs) | 3 | Backend |
| Write integration tests for platform metric query API (including 403 for missing role) | 3 | Backend |

## Phase 4 — Production Hardening (\~25 SP)

| Story | SP | Owner Area |
| --- | --- | --- |
| Write automated security tests (T1–T6 threat model matrix) | 5 | Backend |
| Implement access audit logging to event-service for all cross-tenant reads | 3 | Backend |
| Conduct privacy impact assessment for feedback and operator audit log views | 3 | Privacy team + Backend |
| Implement rate limiting per user IP on all workspace-service endpoints | 3 | Backend |
| Add circuit breaker pattern for upstream service calls (tenant-service, value-service) | 3 | Backend |
| Responsive design pass: tablet and mobile breakpoints for all views | 5 | Frontend |
| Accessibility audit and remediation (WCAG 2.1 AA) | 5 | Frontend |
| Build Platform Admin view (operator-only system metrics) | 5 | Frontend |
| Build Public Shell (service catalogue, showcase, consultation form) | 5 | Frontend |

## Story Point Summary

| Phase | Estimated SP | Key Risk |
| --- | --- | --- |
| Phase 1 — Foundation | \~33 | Cross-realm SSO spike may add 3–5 SP if identity work is needed |
| Phase 2 — Core Experience | \~36 | Subscription and feedback API extensions require coordination with service teams |
| Phase 3 — Reporting | \~45 | TimescaleDB provisioning + per-service instrumentation is highest-risk phase; most cross-team coordination needed |
| Phase 4 — Production Hardening | \~37 | Accessibility audit scope can grow; privacy review timing uncertain |
| **Total** | **\~151** |  |

## Dependencies Map

```text

Phase 1: Foundation
  ├── Keycloak roles provisioned (identity team)
  ├── Redis available in target namespace
  ├── tenant-service API accessible (existing)
  └── directory-service API accessible (existing)

Phase 2: Core Experience
  ├── Phase 1 complete
  ├── notification-service subscription listing API (may need new endpoint)
  ├── event-service audit query API (may need new endpoint)
  └── feedback-service read API (may need new endpoint)

Phase 3: Reporting
  ├── Phase 1 complete
  ├── TimescaleDB provisioned
  ├── Agreement on service_usage event names across service teams
  └── value-service team capacity for new platform metric query endpoint

Phase 4: Production Hardening
  ├── Phase 2 complete
  ├── Security team availability for review
  ├── Privacy team availability for PIA
  └── Accessibility tester / screen reader testing resources
```

## Sprint Allocation Suggestion

| Sprint | Focus | Pod |
| --- | --- | --- |
| Sprint 152 | Spike: scope, SSO validation, architecture review | Pod D (Global Tenant) + Pod B (OP-EX / CS-5212) |
| Sprint 153 | Phase 1: Setup, Keycloak, /api/session, TenantRepository | Pod D primary; Pod B for TimescaleDB investigation |
| Sprint 154 | Phase 1 complete: Overview + My Tenants views working end-to-end | Pod D |
| Sprint 155–156 | Phase 2: Subscriptions, Audit, Feedback, Services views | Pod D |
| Sprint 157–158 | Phase 3: Reporting pipeline, instrumentation, Reports view | Pod D + Pod B cross-team |
| Sprint 159–160 | Phase 4: Hardening, security review, accessibility, public shell | Pod D + stakeholder review |
