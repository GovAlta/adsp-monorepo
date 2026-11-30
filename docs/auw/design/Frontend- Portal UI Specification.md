# Frontend: Portal UI Specification

**Parent:** ADSP Unified Workspace  ·  **Area:** Frontend  ·  **Status:** DRAFT

# Overview

The Portal UI is a React SPA hosted at a single URL (`https://adsp.alberta.ca` or similar). It renders one of three shells based on the user's authentication state and platform roles, shares the same codebase and design system, and uses hash-based routing for navigation between views.

The design uses Alberta Design System 2.0 — Alberta blue (`#0070C4`), dark navy (`#00305A`), Inter typeface, card-based layouts, and GoA component tokens. The interactive prototype at <https://claude.ai/artifact/KSR351JR95eYhd8rUyYQsm> demonstrates the layout and information architecture.

## Three Shells

| Shell | Trigger Condition | Navigation Items | Color Treatment |
| --- | --- | --- | --- |
| **Public Front Door** | Unauthenticated, or authenticated with no ADSP tenant | Service Catalogue, Showcase, Project Planner, Consultation, Sign In | Alberta blue header, light background, feature cards |
| **My ADSP (Authenticated)** | Authenticated user with ≥1 ADSP tenant, no platform role | Overview, My Tenants, Services, Subscriptions, Audit Log, Reports, Feedback | Sidebar nav, tenant cards, role badges |
| **Operator / Admin** | User has `platform:operator` or `platform:admin` role | All Authenticated items + Platform Admin, plus operator-mode indicators in all views | Red operator badge in nav; Platform Admin view unlocked |

## Navigation and Information Architecture

```text

Top-level navigation (sidebar on desktop, bottom sheet on mobile):

PUBLIC SHELL:
  / (home)         → Feature overview, service catalogue
  /showcase        → Tenant showcase / case studies
  /project-planner → Project Planner app
  /consultation    → Request a consultation
  [Sign In button] → GoA OIDC flow

AUTHENTICATED SHELL (requires login):
  #overview        → Dashboard: greeting, tenant cards, stats, recent activity
  #tenants         → My Tenants: table with search, filter, role badges, service chips
  #services        → Services: platform service catalogue with adoption indicators
  #subscriptions   → Subscriptions: all subscriptions across tenants
  #audit           → Audit Log: tenant-scoped (operator sees cross-tenant)
  #reports         → Reports: Tenant Analytics + Platform Analytics (operator only)
  #feedback        → Feedback: submissions with ratings and triage status
  [platform:admin] → #platform → Platform Admin: system metrics, all tenants

OPERATOR ADDITIONS (overlaid on Authenticated shell):
  All views show cross-tenant data
  Platform Admin nav item unlocked
  Operator banner in nav
```

## View Specifications

### Overview Dashboard

- **Greeting card:** User name, current date, role summary ("You have admin access to 3 tenants")
- **Stat tiles (4-up):** Total Tenants (accessible), Active, Service Instances, Open Subscriptions
- **Tenant cards:** Up to 6 most-recent tenants; each shows name, realm, role badge, service chips (max 4), status chip, "Open Tenant" button
- **Recent Activity feed:** Last 10 audit events across accessible tenants (operator: all tenants)
- **Platform Status widget:** Green/yellow/red from status-service; links to status page

### My Tenants View

- **Search bar:** Instant filter on tenant name and realm
- **Status filter:** Active / Inactive / All
- **Table columns:** Tenant Name, Realm ID, Your Role, Services (chip list), Status, Last Active, Actions
- **Actions per row:** "Open Tenant" (SSO link), "View Services", "View Reports" (tenant-scoped)
- **Empty state:** No accessible tenants — links to request access or contact ADSP team
- **Pagination:** 25 per page; total count in header

### Services View

- **Platform service cards:** Name, description, version, adoption indicator bar, "View Docs" link, "View in Tenants" button
- **Adoption bar:** Shows % of accessible tenants using this service (operator: all tenants)
- **Filter by tag:** Forms, Notifications, Files, Calendar, Analytics, Identity, etc.
- **Search:** Filter by service name

### Reports View

- **Tab: Tenant Analytics** — tenant-scoped metrics for a selected tenant; accessible to tenant-admin and above
- **Tab: Platform Analytics** (operator only) — service usage table (see Reports screenshot)
- **Platform Analytics table columns:** Service Name, Active Tenants (count), Adoption %, New This Month, Activity Volume (30d), Success Rate, 30d Trend (sparkline), Details
- **Details panel (expandable row):** Top 5 tenants by usage, error breakdown, avg duration
- **Time range selector:** 7d / 30d / 90d / 12m

### Platform Admin View (Operator Only)

- **Platform metrics:** Total tenants, active tenants (30d), avg services per tenant, platform uptime
- **Service adoption bars:** All 9 services with adoption % and error rate indicator
- **Top tenants by activity:** Table of most active tenants (by total events, 30d)
- **API request volume:** Daily sparkline for total API requests across platform

## Component Library

| Component | Props | Used In |
| --- | --- | --- |
| `TenantCard` | tenant, role, services\[\], status, onOpen | Overview, My Tenants |
| `ServiceChip` | serviceName, url, adminUrl | TenantCard, Services |
| `RoleBadge` | role, variant (admin/member/operator) | TenantCard, My Tenants |
| `MetricsSparkline` | data\[\], width, height, color | Reports, Platform Admin |
| `AdoptionBar` | percent, label, errorRate | Services, Platform Admin |
| `AuditEventRow` | event, tenant, expanded | Audit Log |
| `StatTile` | label, value, trend?, icon | Overview, Reports |
| `OperatorBanner` | role | Sidebar nav (operator only) |

## Accessibility Requirements

- WCAG 2.1 AA compliance (GoA standard)
- All interactive elements keyboard-navigable
- Role badges announced by screen readers with full text (not just color)
- Tables have column headers with `scope="col"`
- Charts and sparklines have accessible `aria-label` summaries
- Color is never the sole means of conveying information (status = color + text label)
- Focus ring visible in all interactive states

## Responsive Design

- **Desktop (\>1024px):** Sidebar navigation, 2-3 column card grids, wide tables
- **Tablet (768–1024px):** Collapsible sidebar, 2-column card grid, horizontal scroll on tables
- **Mobile (\<768px):** Bottom navigation bar, 1-column cards, stacked table rows or card view
- **Min supported width:** 375px (iPhone SE)

## Suggested Stories

| Story | Points | Notes |
| --- | --- | --- |
| Set up unified-workspace-app Nx project with Alberta DS 2.0 tokens and routing | 3 | Foundational setup; includes shell switcher skeleton |
| Implement SessionContext and useSession hook; wire to /api/session | 5 | Drives shell rendering and all data hooks |
| Build TenantCard, ServiceChip, RoleBadge, StatTile components | 5 | Core component library; includes unit tests |
| Build Overview Dashboard view | 5 | Greeting, stat tiles, tenant cards (up to 6), recent activity, platform status |
| Build My Tenants view | 5 | Searchable/filterable table; SSO "Open Tenant" links; pagination |
| Build Services view (service catalogue with adoption indicators) | 3 |  |
| Build Subscriptions view (cross-tenant listing) | 3 |  |
| Build Audit Log view (tenant-scoped; cross-tenant for operators) | 3 |  |
| Build Reports view: Tenant Analytics tab | 5 |  |
| Build Reports view: Platform Analytics tab (operator-only) | 5 | Requires reporting pipeline (see Backend: Cross-Tenant Reporting Pipeline) |
| Build Feedback view | 3 |  |
| Build Platform Admin view (operator-only) | 5 |  |
| Responsive design pass: tablet and mobile breakpoints for all views | 5 |  |
| Accessibility audit and remediation (WCAG 2.1 AA) | 5 | Include screen reader testing |
