# ADSP Unified Workspace

**Status:** PROTOTYPE  ·  **Review:**   ·  **Owner:** Sanchit Raizada  ·  **Epic Lead:** Kevin Chow, Roy Styan  ·  **Previously known as:** ADSP Global View / Global Tenant

# Overview

ADSP Unified Workspace is the proposed **cross-tenant, role-aware portal** that sits above ADSP's existing tenant-specific administration model. It provides a *single front door and single pane of glass* for discovering tenants, services, applications, roles, subscriptions, audit events, feedback, usage reports and platform health — without weakening the strict tenant isolation on which ADSP is built.

The concept responds to a structural gap: ADSP is correctly organized around isolated tenants and realm-specific URLs, but several user and operator needs cross tenant boundaries. Today, people must manually construct realm URLs, navigate separate applications for feedback, subscriptions, reports and status, or rely on institutional knowledge to understand which services a tenant uses.

**Important:** This is a formative concept moving into an AI-assisted prototype. The November 27, 2026 discussion was explicitly exploratory. The prototype is intended to test product shape — it is **not** an approved production architecture or finished specification. Production adoption requires security, architecture, privacy, accessibility and support reviews.

## Live Interactive Prototype

An interactive HTML prototype is available using Alberta Design System 2.0 styling:
<https://claude.ai/artifact/KSR351JR95eYhd8rUyYQsm>


The prototype includes 8 interactive views: Overview, My Tenants, Services, Subscriptions, Audit Log, Reports (CS-5212), Feedback, and Platform Admin. Each view contains synthetic/dummy data representative of real ADSP tenant structure.

## Prototype Screenshots

**Overview Dashboard**


Greeting, stat tiles (Total Tenants, Active, Service Instances, Subscriptions), tenant cards with service chips, recent activity feed, and platform status.

**My Tenants View**


Searchable, filterable table showing all accessible tenants — Realm ID, role per tenant, services used, status, and SSO-aware "Open Tenant" buttons.

**Reports — Platform Analytics (Epic CS-5212)**


Platform summary (31 active tenants, 1,284 sign-ins), service usage table with active tenant counts, adoption %, activity volume, outcome rates, and 30-day trend sparklines.

**Service Adoption Matrix**


Cross-tenant adoption matrix: which of the 9 ADSP services each tenant uses, with adoption rates per service at the bottom.

**Audit Log**


Cross-tenant audit events with tenant tags, actor, service, event level badges (Create / Deploy / Warning / Error), and full-text search.

**Platform Admin View**


Restricted operator view: service adoption bars with error rates, platform uptime, API request volume, and cross-tenant service breakdown.

**Subscriptions**


Global subscription overview: all notification subscriptions across tenants with channel (Email / Push / Slack), status, and trigger event.

**Feedback**


Cross-tenant feedback submissions from business analysts and end users, with star ratings, comments, service tags, and triage status.

## Why This Capability Is Needed

| Problem Today | How Unified Workspace Solves It |
| --- | --- |
| Users must manually construct realm-specific URLs to open a tenant | "My Tenants" view + SSO-aware "Open Tenant" links — no manual URL construction |
| No single place to see all tenants a user can access | Role-aware tenant cards showing access level, services and applications per tenant |
| Access differences between tenants are hard to diagnose | Role/access summary per tenant card; "insufficient access" shown clearly |
| Subscription management spread across separate tenant apps | Global Subscriptions view consolidates all subscriptions across tenants |
| Feedback only accessible through TMW — hard for business analysts | Dedicated Feedback view, filterable by tenant, service and rating |
| Cross-tenant adoption questions are hard to answer (*"How many tenants use Form?"*) | Service Adoption Matrix and Reports view answer these at a glance |
| Audit events are tenant-scoped — operator investigation requires switching contexts | Cross-tenant Audit Log with tenant tags allows platform-level investigation |
| Useful ADSP apps (Showcase, Project Planner, MCP Registry) are hard to discover | Quick Links in sidebar and future Service Catalogue surface all tools |
| OpenShift metrics only retain \~2 weeks of history; no month-over-month trends | Reports view backed by TimescaleDB aggregates + daily rollup provides historical data |

## Design Principles

1. **Preserve strict tenant isolation.** Global discovery must never create a path for one tenant to retrieve another tenant's protected data. The UI is never the security boundary — the backend enforces it independently.
2. **Start read-only.** The initial experience aggregates and links to existing capabilities rather than creating new cross-tenant write actions.
3. **Use the signed-in user's identity.** Every cross-tenant access and delegated action must be attributable to the individual user and auditable.
4. **Make access understandable.** Users see which tenants, services and roles they have, in plain language — not raw Keycloak role strings.
5. **Do not rebuild monitoring platforms.** Expose standardized, tenant-labelled metrics and link to Grafana; do not create a new alerting stack.
6. **Support multiple personas.** System admins, ADSP operators, tenant admins, tenant members and general GoA users each need different views — a single shell with role-aware rendering.
7. **Treat it as a product front door, not only an operations dashboard.** Service discovery, public showcase, Project Planner, consultation requests and platform notices all belong here.

## Intended Audiences (Personas)

| Persona | Primary Needs | Key Views |
| --- | --- | --- |
| **System Administrator** | Broad platform inventory, infrastructure context, security oversight | Platform Admin, Audit Log, all tenant data |
| **ADSP Operator / Support** | Support multiple tenants, investigate issues, understand adoption, trace activity | Cross-tenant discovery, authorized operational summaries, tenant-switching, audit |
| **Tenant Administrator** | Understand accessible tenants, roles, services, applications, subscriptions | My Tenants, Services, Subscriptions, Reports (tenant-scoped) |
| **Tenant Member** | Find the right tenant/application, understand own access | My Tenants (filtered), role-aware cards, SSO drill-down links |
| **General GoA / Unaffiliated User** | Learn what ADSP offers, discover examples, request help | Public front door: Service Catalogue, Showcase, Project Planner, Consultation |

## Three Experience Shells

The portal has three distinct modes, rendered by the same application based on identity and role:

| Shell | Who Sees It | Key Content | Authorization |
| --- | --- | --- | --- |
| PUBLIC Front Door | Anyone — unauthenticated or no ADSP tenant | Service catalogue, Showcase, Project Planner, consultation entry, maintenance banners | No authentication required; no tenant data exposed |
| AUTHENTICATED My ADSP | Any GoA user with ≥1 accessible ADSP tenant | My Tenants, role summaries, Subscriptions, Feedback, Audit events (scoped), Reports (tenant) | Bearer token; tenant-scoped data only; each section enforced by backend |
| OPERATOR / ADMIN Platform View | Users with `platform:admin` or `platform:operator` role | All Tenants, Platform Admin, cross-tenant Audit Log, Platform Analytics (Reports), service adoption metrics | Dedicated platform role; backend enforces independently; all access audited |

## Sub-Pages (Technical Detail)

The following sub-pages provide in-depth technical specification and implementation stories for each major area. Each sub-page includes candidate Jira stories with sizing and acceptance criteria.

- **Technical Architecture** — System components, data flows, API boundaries, database design, caching strategy
- **Identity & Authorization Model** — Cross-realm SSO, canonical role model, Keycloak integration, token handling, data classification matrix
- **Backend: Global Discovery Service** — New service API, tenant/service indexing, role discovery, caching
- **Backend: Cross-Tenant Reporting Pipeline** — TimescaleDB aggregates, daily rollup, platform-scoped metric queries, reporting APIs
- **Frontend: Portal UI Specification** — Three shells, navigation model, component library, accessibility, responsive design
- **Security & Tenant Isolation Design** — Threat model, risk register, security controls, isolation tests, production readiness gates
- **Implementation Roadmap & Stories** — Phased delivery plan, full story backlog with sizing, sprint allocation

## Assigned Actions (November 27 Meeting)

| Action | Owner | Expected Outcome | Target Date |
| --- | --- | --- | --- |
| Build and deploy AI-assisted prototype to SDS dev namespace | Kevin Chow | Demonstrable Unified Workspace prototype |  |
| Supply requirements and pain points | Sanchit, Roy Styan, Subbu Mettu, Thang Lam, Paul Li, Jason Dust, Team | Personas, discovery, reporting, access and operational requirements |  |
| Define generic cross-tenant metrics / dashboard requirements | Roy | Tenant switching, endpoint metrics, HTTP statuses and errors |  |
| Ensure identity and audit controls are preserved | Jason Dust | Individual attribution and traceability for cross-tenant activity |  |
| Review prototype and determine next steps | Sanchit Raizada + group | Refined scope, architecture decision and backlog |  |

## Key Open Decisions

* [ ] Is the long-term product primarily an operator console, tenant portal, public front door, or one shell containing all three?
* [ ] Confirm final product name: "Unified Workspace," "My ADSP," "Global View" or another name
* [ ] Can tenant count and service adoption data be public, GoA-wide, or operator-only?
* [ ] What are the canonical cross-realm roles? (system-admin, operator, report-viewer, tenant-admin, tenant-member)
* [ ] Is there a dedicated global backend service, or is the reporting data layer sufficient?
* [ ] How does Grafana tenancy and dashboard authorization map to ADSP roles?
* [ ] What evidence is needed to move from prototype → pilot → production?

## Source Documents

- Epic discussions - Global View meeting transcript, November 27, 2026
- ADSP Daily Standup, November 25 and 27, 2026
- ADSP Team Backlog Grooming, November 25, 2026
- Requirements: ADSP Service Metrics Reporting ([Requirements: ADSP Service Metrics Reporting](https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5156569387/Requirements+ADSP+Service+Metrics+Reporting))
- Design: ADSP Service Metrics Reporting ([Design: ADSP Service Metrics Reporting](https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5162533052/Design+ADSP+Service+Metrics+Reporting))
- Epic CS-5212: Usage / Service Metrics
