# ADSP Global View — Consolidated Context

**Prepared:** November 27, 2026, 11:23 a.m. Mountain Time  
**Status:** Formative concept moving into an AI-assisted prototype  
**Classification:** Internal working context; source material includes Protected A information  
**Naming note:** This briefing uses **ADSP Global View**. “Global Viiew” appears to be a spelling variation, not a separate initiative.

---

## 1. Executive summary

ADSP Global View is the proposed cross-tenant experience above ADSP’s existing tenant-specific administration model. It is intended to become a **single front door and “single pane of glass”** for discovering ADSP tenants, services, applications, permissions, subscriptions, feedback, reports, audit information, health and usage data—without weakening the tenant isolation on which ADSP is built.

The concept responds to a structural gap: ADSP is correctly organized around isolated tenants and realm-specific URLs, but several user and operator needs cross tenant boundaries. Today, people often need to know which tenants they can access, why their access differs between tenants, which services are in use, where applications are deployed, how a tenant is behaving operationally, and where to find scattered ADSP applications. These needs are difficult to meet through the current Tenant Management Web application (TMW), separate service applications, OpenShift consoles, or manual knowledge of realm-specific URLs.

The initiative is currently **not an approved production architecture or finished product specification**. The November 27 discussion was explicitly formative. The immediate direction is to use the existing AI/harness approach to build a small, primarily view-only prototype in the SDS development namespace, review it on Tuesday, December 1, and use the result to refine requirements and architecture.

The strongest current design principles are:

1. **Preserve strict tenant isolation.** Global discovery must not create a path for one tenant to retrieve another tenant’s protected data or operational detail.
2. **Start read-only.** The initial experience should aggregate and link to existing capabilities rather than create new cross-tenant write actions.
3. **Use the signed-in user’s identity.** Cross-tenant access and any delegated action must remain attributable to the individual user and auditable.
4. **Make access understandable.** Users should see which tenants, services and roles they have, and safely diagnose differences between tenants.
5. **Do not rebuild monitoring platforms.** ADSP should expose standardized, tenant-labelled metrics and provide access to Grafana or equivalent dashboards rather than create a new alerting stack.
6. **Support multiple personas.** System administrators, ADSP operators, tenant administrators, tenant members and general Government of Alberta users need different views.
7. **Treat it as a product front door, not only an operations dashboard.** The concept also includes service discovery, public/read-only showcase content, Project Planner, subscriptions, feedback, consultation requests and platform notices.

---

## 2. What ADSP Global View is

### Working definition

> A role-aware, environment-specific ADSP portal that provides global discovery and appropriate cross-tenant visibility, then lets users drill into existing tenant-specific experiences through SSO while preserving tenant authorization boundaries.

### Core value proposition

ADSP Global View would give users one place to answer questions that are hard to answer today:

- Which ADSP tenants can I access?
- What role or level of access do I have in each tenant?
- Which services and applications are associated with those tenants?
- Where do I go to administer or inspect a specific tenant without manually constructing a realm URL?
- What feedback, subscriptions, notifications or audit events are relevant to me?
- Which ADSP services are being adopted and used?
- How is a tenant or service behaving operationally?
- Where can a new user discover ADSP examples, Project Planner, support and consultation options?
- Where can ADSP operators see cross-tenant adoption and operational patterns without repeatedly entering separate tenant environments?

### What it is not

At this stage, it is **not** intended to be:

- a replacement for the existing tenant administration experience;
- a general-purpose cross-tenant write console;
- a new monitoring, alerting or visualization platform that duplicates Grafana;
- a mechanism for bypassing tenant-specific authorization;
- an unrestricted view of one ministry or tenant’s detailed operational information by another tenant;
- a finalized production architecture;
- simply a marketing website or simply an internal operations dashboard.

The current concept combines four related product roles: **front door, discovery layer, operator view and tenant drill-down hub**.

---

## 3. Why the capability is needed

### 3.1 ADSP is tenant-centric, but important needs are cross-tenant

ADSP’s tenant model is considered valid and should remain. The gap appears when users or operators need a view across tenants. Current management and reporting are primarily tenant-scoped, while usage reporting, access discovery, support, audit investigation, subscriptions and platform operations often span multiple tenants.

### 3.2 The current experience is opaque and fragmented

Several useful ADSP applications exist separately and are difficult to discover. Examples raised in the discussion included the subscription application, feedback access, reports, status information, Project Planner and showcase material. A user may need prior knowledge of a URL or must enter a technical management application that is poorly suited to a business analyst or non-technical user.

### 3.3 Access differences are hard to diagnose

A user can have working access in one tenant and fail in another, with no simple view of the roles and services available in each place. The proposed experience would list accessible tenants and summarize the user’s relevant access in a safe, understandable form.

### 3.4 Operators lack a durable, consolidated operational view

OpenShift metrics were described as retaining only roughly two weeks of history, which is insufficient for longer-term analysis such as month-over-month or previous-holiday-season trends. Support staff also currently enter individual tenant contexts after an issue is reported. A consolidated experience could provide links and data for longer-term Grafana dashboards, HTTP status/error views, service-operation metrics and tenant context switching.

### 3.5 ADSP needs a visible product front door

The discussion expanded beyond operations. The Global View could expose public or broadly readable information about ADSP, examples, Project Planner, available services, MCP resources, consultation requests, platform contact channels and maintenance banners. Authenticated users would receive additional personalized and tenant-specific content.

---

## 4. Intended audiences and role model

The role model is not finalized, but four main personas emerged.

| Persona | Primary needs | Likely view |
|---|---|---|
| **System administrator** | Broad platform inventory, infrastructure and security context, operational oversight | Global tenant inventory, broad service and operational visibility, tightly controlled administration links |
| **ADSP operator/support team** | Support multiple tenants, investigate issues, understand adoption, access logs/metrics and trace activity | Cross-tenant discovery, authorized operational summaries, tenant switching, auditability and support tooling |
| **Tenant administrator or tenant member** | Understand accessible tenants, roles, services, applications, subscriptions and tenant-specific data | “My tenants” view, role-aware cards, tenant-scoped reports, links to existing tenant administration |
| **General GoA or unaffiliated user** | Learn what ADSP offers, discover examples and request help | Public/read-only service catalogue, showcases, Project Planner and consultation/support entry points |

A key unresolved question is how much information should be public, broadly visible to Government of Alberta users, restricted to tenant users, or reserved for ADSP operators. The UI must reflect authorization; the backend must independently enforce it.

---

## 5. Proposed experience and information architecture

### 5.1 Public or broadly readable front door

Potential content:

- ADSP service catalogue and concise service descriptions;
- Project Planner and other showcase examples;
- MCP server registry or related developer resources;
- support and consultation request entry points;
- platform contacts and communication channels;
- status notices and administrator-managed maintenance banners;
- selected aggregate adoption information, subject to classification and privacy decisions.

The analogy raised was the MCP server registry’s read-only experience: a person could see useful information even without having an ADSP tenant.

### 5.2 Authenticated “My ADSP” / “My tenants” view

Potential content:

- all tenants the user can access in the selected environment;
- role/access summary for each tenant;
- services the user can see or use in each tenant;
- applications associated with the user or tenant;
- SSO links to open the existing tenant/realm experience;
- relevant feedback, subscriptions, notifications and audit events;
- tenant-scoped reports and links to operational dashboards;
- deployment or namespace references where appropriate and authorized.

The user should not have to know a Realm ID and manually construct a URL.

### 5.3 Operator and platform view

Potential content:

- global tenant discovery and inventory;
- adoption reporting: number of tenants, services used by each tenant, and number of tenants using each service;
- tenant-context switching for operational investigation;
- HTTP status, error and endpoint/service metrics;
- audit-event discovery;
- longer-term trend links or embedded Grafana views;
- access and role troubleshooting;
- platform notices and communications.

### 5.4 Left-side service navigation

The proposed layout includes a service-oriented navigation area so separate or obscure ADSP applications have a discoverable home. Candidate areas raised in the discussion include:

- tenant discovery;
- service catalogue;
- reports and metrics;
- audit events;
- feedback;
- subscriptions and notifications;
- status information;
- Project Planner and showcase content;
- support or consultation requests.

### 5.5 Drill-down rather than replication

Where a detailed tenant-specific function already exists, Global View should link or redirect into that experience using SSO. This reduces duplication and allows the global layer to focus on discovery, summary and navigation.

---

## 6. Metrics, reporting and observability context

Global View is closely connected to the ADSP usage-metrics and Operational Excellence work, but they should remain separable concerns.

### Current metrics direction

The November 25 backlog discussion identified two report classes:

- **tenant-only reports**, which remain tenant-scoped; and
- **cross-tenant reports**, intended for adoption and platform-level understanding.

The first services identified for metric coverage were:

1. Event Service
2. Form Service
3. File Service
4. Notification Service
5. PDF Service

The emerging metric pattern includes service summaries, trends and insights. The desired questions include:

- How many tenants exist?
- Which services does each tenant use?
- How many tenants use each service?
- What are the HTTP response/error patterns for a tenant?
- How can an operator switch tenant context and quickly investigate an incident?

### Use Grafana for dashboards and alerts

The direction was not to spend significant effort creating a proprietary dashboarding system. ADSP should produce usable, standardized metrics; Grafana or another visualization platform should provide dashboards and alerts. Global View can link to or embed authorized views.

### OpenTelemetry and data portability

Metrics should align with OpenTelemetry where feasible so authorized consumers can extract data into other dashboards or data pipelines. Tenant should be a usable label/dimension in aggregate data. This design must avoid allowing a tenant-scoped credential to query another tenant’s underlying data.

### Retention

The discussion highlighted the inadequacy of short OpenShift retention for long-term operational analysis. Retention, aggregation and archival requirements remain open and should be treated separately from the portal UI.

---

## 7. Security, identity and isolation requirements

Security is the central architectural constraint.

### Non-negotiable principles

- Preserve the existing tenant isolation model.
- Never rely on UI filtering as the security boundary.
- Authenticate users as themselves; do not collapse activity into a shared platform identity.
- Record who viewed or changed information when auditing is required.
- Allow only data and actions authorized for the current user and context.
- Do not expose detailed tenant operational data to other tenants by default.
- Treat public aggregate metrics, GoA-wide aggregate metrics, operator-only metrics and tenant-specific metrics as different data classes.

### Cross-tenant authorization challenge

Current tenant tokens and services were described as deliberately tenant-scoped. This is a strength, but it means a portal cannot simply call every tenant service with a normal tenant credential. The backlog discussion raised the possibility of:

- a dedicated global/unified application;
- a separate backend limited to approved reporting tables or aggregate metrics;
- core-realm or platform permissions for authorized cross-tenant roles;
- role-aware views that expose only appropriate data;
- using tenant labels in a centralized metrics store rather than directly querying each tenant’s value service.

No final option was selected.

### Access discovery

Role information may be sourced from Keycloak or related identity data, but it must be simplified and exposed safely. A list of internal roles can itself confuse users or leak implementation detail if not designed carefully. The experience should distinguish:

- “You can access this tenant/service”;
- “You are a tenant administrator”;
- “You lack the role required for this function”; and
- internal platform roles that should not be surfaced broadly.

---

## 8. Architecture shape under discussion

The following is a synthesis of the discussion, not an approved architecture.

1. **Environment-specific global endpoints**  
   A generic global URL for each environment (for example, separate development, UAT and production entry points), not tied to a tenant realm.

2. **SSO and role-aware experience**  
   The signed-in identity determines whether the user sees public content, “my tenants,” operator capabilities or system-administrator content.

3. **Global discovery/index layer**  
   A service may be needed to discover accessible tenants, services, applications and roles. The meeting noted that some caching or indexing may be required rather than querying all tenant systems on every page load.

4. **Tenant drill-down**  
   Detailed administration remains in the current tenant experience, opened through SSO-aware links.

5. **Dedicated aggregate/reporting backend**  
   Cross-tenant reporting should use an explicitly designed backend or data store, not a loophole through tenant APIs.

6. **Metrics pipeline**  
   Services emit standardized, tenant-labelled metrics; retention and visualization are handled through the observability stack, with Global View linking to or embedding authorized views.

7. **Audit trail**  
   Access and supported actions remain attributable to the user and tenant context.

8. **Progressive enhancement**  
   Begin with discovery, read-only summaries and links. Add new actions only after authorization, audit and product need are explicitly designed.

---

## 9. MVP and prototype scope

### Recommended prototype slice based on the meeting

The prototype should demonstrate:

- a front-door landing page;
- role/persona-sensitive navigation;
- a “My tenants” list;
- tenant cards with safe role/access summaries;
- service/application discovery;
- SSO-style drill-down links or placeholders;
- representative sections for reports, audit events, feedback and subscriptions;
- a dashboard link/embedding concept;
- public/read-only showcase and Project Planner entry points;
- platform contact/consultation and maintenance banner concepts.

### Initial exclusions

- new cross-tenant write actions;
- broad tenant administration from the global layer;
- a custom alerting engine;
- a complete production data-integration architecture;
- unrestricted cross-tenant operational detail;
- final UX, naming or information classification decisions.

The prototype is intended to test the product shape and AI/harness workflow, not prove production readiness.

---

## 10. Current status, ownership and immediate actions

### Status as of November 27, 2026

- The concept is supported in principle by the November 27 participants.
- A standalone/global experience was preferred over forcing cross-tenant reporting into TMW, although the final architecture remains open.
- The work was described as part of the upcoming epic/sprint planning context.
- No directly matching GitHub issue or pull request was found in the indexed GitHub issue/PR search at the time of this review.
- A production repository, branch, deployment URL or completed prototype was not identified in the retrieved material.

### Assigned actions from the November 27 meeting

| Action | Owner(s) | Expected outcome |
|---|---|---|
| Build and deploy an AI-assisted prototype to the SDS development namespace | Kevin Chow | Demonstrable Global View prototype |
| Supply requirements and pain points | Roy Styan, Subbu Mettu, Thang Lam, Paul Li, Jason Dust | Personas, discovery, reporting, access and operational requirements |
| Define generic cross-tenant metrics/dashboard requirements | Paul Li | Tenant switching, endpoint metrics, HTTP statuses and errors |
| Ensure identity and audit controls are preserved | Jason Dust | Individual attribution and traceability for cross-tenant activity |
| Review the prototype and determine next steps | Sanchit Raizada and the group | Refined scope, architecture and backlog |

The proposed group walkthrough is **Tuesday, December 1, 2026**.

### Follow-up after the meeting

Sanchit asked Jason Dust to run a local AI build using the harness for ADSP Global View, in parallel with Kevin, so Jason could experience the process and help shape how it evolves. Jason replied that he would work with Kevin to understand the setup.

---

## 11. Timeline and origin

### October 2026 — broader ADSP improvement backlog

The ADSP Related Tasks material established the broader need to make ADSP easier to consume and more enterprise-ready. It included a specific task to assess a **global notification subscription experience**, covering global subscription discovery, central preferences, unsubscribe behaviour, tenant boundaries, identity, privacy and consent.

This material also emphasized ADSP product positioning, service maturity, a default application baseline, “reuse before custom build,” and OpenTelemetry/observability. Global View is a natural convergence point for several of these workstreams but is broader than the original subscription task.

### November 19 — need for centralized tenant administration visibility

A daily stand-up discussion identified the absence of a centralized place to see all tenants. Usage metrics work was already moving toward an ADSP-team-only page listing tenants.

### November 25 — metrics and global-tenant discussions become concrete

The daily stand-up connected Operational Excellence, service/business metrics and a “global view/global tenant” idea. The backlog-grooming session then distinguished tenant and cross-tenant reports, debated who should see aggregate data, identified permission concerns, and suggested a dedicated unified app or reporting backend. Usage metrics and the global-tenant epic were described as next-sprint work.

### November 27 — concept definition and prototype direction

The 10:30–11:00 a.m. Global View discussion consolidated the concept into a role-aware ADSP front door and cross-tenant discovery layer. The group agreed to prototype it using the AI/harness method and review the result on December 1.

---

## 12. Relationship to the AI harness and governed registry proposal

The attached **Governed Registry for Approved AI Harnesses and Instruction Files** proposal does **not** define ADSP Global View. It is related because the prototype is expected to be generated using the team’s AI/harness approach.

The proposal recommends governing reusable harnesses, instruction/configuration files, standards, ownership, releases and lifecycle controls in GitHub Enterprise. It treats Keystone as the first candidate approved development harness after readiness review and calls for a staged pilot.

For Global View, that means:

- the prototype can be an AI/harness experiment;
- the inputs should be traceable (requirements, transcripts and source context);
- the generated result should not be mistaken for an approved production design;
- production adoption should require security, architecture, privacy, accessibility, licensing and support checks as applicable;
- releases should be versioned and evidence-based;
- the prototype should generate reusable learning for the harness and eval process.

The attached image is a screenshot of the same governed-registry proposal. It does not add separate Global View requirements.

---

## 13. Relationship to ADSP regression/eval work

The ADSP eval and regression work is adjacent rather than part of the Global View scope. It is important because a cross-tenant portal introduces new acceptance criteria around isolation, identity and role-aware behaviour.

Relevant testing context:

- ADSP already has a substantial Cypress/Cucumber E2E foundation.
- Gaps identified in the broader eval work include API-level acceptance criteria and multi-tenant isolation scenarios.
- Cypress test guidance has been added to the ADSP monorepo so team members and AI tools can follow consistent patterns.
- A Global View production path should add explicit tests for cross-tenant data leakage, role boundaries, tenant switching, audit attribution and safe unauthenticated/read-only behaviour.

---

## 14. Open decisions and unresolved questions

### Product and scope

- Is the long-term product primarily an operator console, a tenant portal, a public ADSP front door, or one shell containing all three experiences?
- What is the product name? “Global View,” “Global Tenant,” “My ADSP” and “unified app” were working descriptions.
- Which services must be surfaced in the first release?
- Should existing report locations remain in parallel, and for how long?

### Visibility and information classification

- Can the number of tenants and service adoption be public, GoA-wide, tenant-visible or operator-only?
- Is “Tenant X uses Service Y” sensitive?
- Which operational metrics are aggregate versus tenant-specific?
- What information can users see about tenants they previously accessed but no longer access?

### Identity and authorization

- What are the canonical roles for system admin, operator, report viewer, tenant admin and tenant member?
- How are roles discovered and normalized across realms?
- Should the global app authenticate through a core realm, a dedicated realm or another pattern?
- How are service-to-service calls authorized without creating a cross-tenant bypass?

### Architecture and data

- Is there a dedicated global backend?
- Which data is queried live versus cached or indexed?
- What are the source-of-truth systems for tenants, roles, applications, subscriptions, audits and metrics?
- How are deleted/archived tenants represented?
- What retention and archival policies apply?
- How does Grafana tenancy and dashboard authorization map to ADSP roles?

### Operations and support

- Who owns the product after the prototype?
- What SLOs, support model and incident process apply?
- Who controls public content, showcases and platform notices?
- What evidence is needed to move from prototype to pilot and from pilot to production?

---

## 15. Key risks and proposed controls

| Risk | Why it matters | Proposed control |
|---|---|---|
| Cross-tenant data leakage | A global portal can unintentionally bypass the strongest ADSP boundary | Dedicated aggregate backend, backend authorization, threat modelling and isolation tests |
| Role confusion | Different realms and services may expose inconsistent role names | Canonical persona/entitlement model with safe role summaries |
| Shared or over-privileged service identity | Activity may become unattributable or overly broad | User identity propagation, least privilege and audit logs |
| Portal becomes a new monolith | Too many services and use cases could accumulate in one UI/backend | Thin-shell design, service links, modular APIs and staged scope |
| Duplicate dashboards and alerts | Rebuilding Grafana would add cost and fragmentation | Standardize metrics and integrate existing observability tooling |
| Misclassification of adoption/operations data | Seemingly harmless metrics may reveal ministry activity | Data classification matrix and audience-specific aggregation |
| Stale cache or inventory | Users may see incorrect tenants, roles or applications | Source-of-truth definition, refresh strategy and freshness indicators |
| Prototype becomes de facto production | AI-generated UI may be adopted without assurance | Explicit prototype label and production readiness gates |
| Unclear ownership | Cross-cutting products can fall between ADSP, platform and domain teams | Named product owner, technical owner and RACI before pilot |
| Uncontrolled actions | A “single pane of glass” can drift into broad administration | Read-only default and separate approval for every new action |

---

## 16. Recommended decisions before the prototype review

1. **Confirm the prototype hypothesis.**  
   “A role-aware Global View can make ADSP significantly easier to discover, operate and support without weakening tenant isolation.”

2. **Define three explicit shells or modes.**  
   Public/read-only, authenticated “My ADSP,” and restricted operator/admin.

3. **Create a data visibility matrix.**  
   For each field—tenant name, service adoption, role, application, metric, audit event, subscription—record source, audience, classification, freshness and authorization rule.

4. **Limit the first build to read-only discovery.**  
   Use deep links for existing tenant actions.

5. **Select two concrete end-to-end scenarios.**  
   - A tenant user finds all accessible tenants, understands roles and opens the correct tenant through SSO.  
   - An ADSP operator selects a tenant, reviews authorized metrics/audit context and traces the investigation to their own identity.

6. **Separate aggregate reporting from tenant APIs.**  
   Do not implement cross-tenant reporting by weakening tenant service boundaries.

7. **Treat observability as a platform integration.**  
   Standardized metrics and Grafana integration should be independently testable from the portal UX.

8. **Create production-readiness gates now.**  
   Security threat model, privacy/classification review, accessibility, architecture review, support ownership, audit design, E2E isolation tests and deployment/runbook evidence.

---

## 17. Suggested acceptance criteria for a first pilot

- Users see only tenants they are authorized to discover.
- A tenant card clearly shows the user’s effective access without exposing unsafe internal role detail.
- Drill-down opens the correct tenant experience through SSO without requiring a manually entered realm identifier.
- Tenant-specific data is never returned for an unauthorized tenant, even if API requests are manipulated.
- Operator-only aggregate data is protected by backend enforcement.
- Any cross-tenant investigation is attributable to the signed-in user.
- The public/read-only experience reveals no tenant-specific protected information.
- Metrics views use standardized data and do not create a second alerting stack.
- Deleted or archived tenants have a defined, non-ambiguous representation.
- The portal shows data freshness and source where cached/indexed data is used.
- Core flows have automated E2E tests, including negative isolation tests.
- The product has named business, product, technical and operational owners.

---

## 18. Source register

The briefing was consolidated from the following directly relevant internal sources retrieved on November 27, 2026:

1. **Epic discussions - Global View** — meeting and full transcript, November 27, 2026, 10:30–11:00 a.m. Mountain Time.
2. **[New] ADSP Daily Standup** — November 27, 2026; epic planning, ownership and global-tenant resourcing context.
3. **[New] ADSP Daily Standup** — November 25, 2026; usage metrics, Operational Excellence and global-view discussion.
4. **[New] ADSP Team Backlog Grooming** — November 25, 2026; tenant/cross-tenant reporting, permissions, services, metrics and next-sprint context.
5. **ADSPA-ADSP-Related-Tasks.md** — cross-tenant subscription, observability, product positioning and AI-development context.
6. **Teams chat between Sanchit Raizada and Jason Dust** — November 27, 2026; local harness build request and Jason’s agreement to work with Kevin.
7. **RE: ADSP Regression Suite - Analysis** — November 2026; eval/E2E maturity, multi-tenant test gaps and Cypress guidance.
8. **Governed Registry for Approved AI Harnesses and Instruction Files** — attached proposal and screenshot; harness governance and lifecycle context.

### Evidence limitations

- The November 27 meeting was explicitly exploratory; statements from it should be treated as direction and requirements input, not approved architecture.
- No directly matching indexed GitHub issue or pull request was found for ADSP Global View during this review.
- No completed Global View prototype, repository path, production URL or final epic identifier was found in the retrieved sources.
- Broad enterprise file searches returned many unrelated records because “global,” “view,” “tenant” and “ADSP” are common terms; this briefing relies on the directly relevant meetings, transcripts, messages and documents that were opened and validated.
