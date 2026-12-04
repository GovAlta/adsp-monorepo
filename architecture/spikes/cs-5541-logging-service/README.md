# CS-5541 Spike: Should ADSP have a Logging Service?

Ticket: [CS-5541](https://goa-dio.atlassian.net/browse/CS-5541) · Epic: CS-5787 Operational Excellence · Date: 2026-12-04
Related: [CS-5592 ADSP Observability Service Proposal](https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5236949050)

## TL;DR

- **Yes, build a small Logging Service.** It stores short, safe "this is what went wrong" messages for each tenant,
  and tenant admins read them in a new **Service logs** page in TMW.
- **Leave today's logs alone.** Winston → OpenShift logs stay as they are, for ADSP staff only.
- **Don't reuse** the event log (value-service), the audit log, OpenShift logs (Loki) or GoA Splunk for this. Each one
  fails on tenant safety, performance or purpose (see [Options](#options-we-looked-at)).
- **Copy what already works.** Build it like audit-service: its own database on the existing ADSP Postgres server,
  tenant taken from the token, nightly clean-up. Keep entries **30 days**.

## The problem in plain words

A tenant asks "why didn't my form send its PDF?". The answer is in ADSP's internal logs, but tenants can't see those
logs: every tenant's lines are mixed together, and they contain internal details. So the tenant opens a support ticket
and waits. A **diagnostic log** is a short, safe note written _for the tenant_, such as "PDF template `intake-v2` was not
found", so they can often fix the problem themselves.

## Four kinds of records (keep them separate)

| Record                   | Answers                                         | Who reads it                      | Where it lives                  | Kept                  |
| ------------------------ | ----------------------------------------------- | --------------------------------- | ------------------------------- | --------------------- |
| Operational log (today)  | "What did the code do?"                         | ADSP developers and support       | Winston → OpenShift logs (Loki) | Cluster setting       |
| **Diagnostic log (new)** | "Why didn't my thing work, and what can I fix?" | Tenant admins                     | Logging Service → Postgres      | 30 days               |
| Event log (today)        | "What happened in the business process?"        | Tenant developers, other services | Event service → value-service   | Forever (no clean-up) |
| Audit log (today)        | "Who did what, to what?"                        | Compliance, security              | Audit service → Postgres        | 90–365 days           |

One sentence each: **events** say something happened, **audit** says who did it, **diagnostic logs** say why something
didn't work, **operational logs** have everything, for us.

## Options we looked at

| Option                                                 | Verdict         | Why                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A. Let tenants search OpenShift logs (Loki)            | No              | All tenants share one OpenShift namespace, so access is all or nothing. Logs are plain text with no tenant label. Raw lines hold internal details. CS-5592 already decided raw logs stay platform-only (decision D4).                                                                |
| B. Store them in value-service, next to the event log  | No              | One table holds every tenant's events and nothing is ever deleted. It's big enough that a recent index change needed special handling for tables over 1 GB. Thousands of extra log rows a day would make it grow faster and risk slowing the event log and metrics for every tenant. |
| C. Store them in audit-service (`diagnostic` category) | Not as the home | Closest fit, but every record needs an actor and a pre-registered action, the store is append-only for compliance, and every read is itself audited. Debug notes would crowd out compliance records. **Copy its design instead.**                                                    |
| D. Use GoA Splunk or Microsoft Sentinel                | Not for tenants | GoA's central tools for application logs (Splunk) and security logs (Sentinel). GoA staff only, Protected B, no per-tenant access.                                                                                                                                                   |
| E. **New small Logging Service**                       | **Yes**         | One clear job, its own retention and scaling. Storage sits behind an API, so it can change later without changing callers.                                                                                                                                                           |

## How it would work

PNG copies of these diagrams, for Confluence or Jira, are in [diagrams/](diagrams).

### 1. A service writes a diagnostic log

The service makes **one call**. The SDK writes the full line to OpenShift logs as today, and sends a short, safe copy to
the Logging Service in the background. The request never waits for it.

```mermaid
sequenceDiagram
    autonumber
    actor User as Applicant
    participant FS as form-service
    participant SDK as ADSP SDK (inside form-service)
    participant OS as OpenShift logs (Loki)
    participant LS as Logging Service
    participant DB as Postgres (log database)

    User->>FS: Submit form
    Note over FS: Submission saved, but PDF template not found
    FS->>SDK: diagnostics.warn(code, message, resource)
    SDK->>OS: Full operational log line (same as today)
    SDK-->>FS: Returns at once (request is not slowed)
    Note over SDK: Batches entries for up to 500 ms
    SDK->>LS: POST /log/v1/entries (service account token)
    Note over LS: Takes tenant and service from the token. Drops unsafe fields.
    LS->>DB: Insert entries
    LS-->>SDK: 202 Accepted
```

### 2. A tenant admin reads the logs in TMW

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Tenant admin
    participant TMW as Tenant Management Webapp
    participant LS as Logging Service
    participant DB as Postgres (log database)

    Admin->>TMW: Open Service logs, filter: last 24 h, form-service, errors
    TMW->>LS: GET /log/v1/entries with the filters (admin's own token)
    Note over LS: Needs log-reader. Uses only the token's tenant.
    LS->>DB: Select entries for that tenant and filters, newest first
    DB-->>LS: One page of entries
    LS-->>TMW: Entries and a link to the next page
    TMW-->>Admin: Time, service, level, message, resource, trace ID
```

### 3. The tenant still needs help: support follows the trace ID

Every entry carries the **trace ID**, the same ID that is in our operational logs and traces. The tenant copies it into
the support ticket, and support sees the full internal detail. The tenant never does.

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Tenant admin
    actor Support as ADSP support
    participant Grafana as Platform Grafana (staff only)
    participant Loki as OpenShift logs (Loki)
    participant Tempo as Traces (Tempo)

    Admin->>Support: Support ticket with the trace ID from the entry
    Support->>Grafana: Search by trace ID
    Grafana->>Loki: Full log lines for that trace
    Grafana->>Tempo: The request's path across services
    Grafana-->>Support: Internal cause (never shown to the tenant)
```

### 4. Old entries are cleaned up every night

```mermaid
sequenceDiagram
    autonumber
    participant Job as Logging Service clean-up job (nightly, one replica)
    participant CS as configuration-service
    participant DB as Postgres (log database)

    Job->>CS: Read retention (default 30 days, tenant may choose 7 to 90)
    Job->>DB: Drop whole days older than the longest retention
    Job->>DB: Delete older entries of tenants with a shorter retention, in batches
```

## What an entry looks like

| Field           | Example                                                                   | Set by                              |
| --------------- | ------------------------------------------------------------------------- | ----------------------------------- |
| `id`            | `5f0c…`                                                                   | Service                             |
| `timestamp`     | `2026-12-04T16:02:11Z`                                                    | Writer                              |
| `tenantId`      | `urn:ads:platform:tenant-service:v2:/tenants/…`                           | Service, from the token             |
| `service`       | `form-service`                                                            | Service, from the token's client ID |
| `environment`   | `prod`                                                                    | Service                             |
| `level`         | `info`, `warn` or `error`                                                 | Writer                              |
| `code`          | `pdf.template-not-found` (stable, documented per service)                 | Writer                              |
| `message`       | `PDF template "intake-v2" was not found.` (max 1,000 characters)          | Writer                              |
| `operation`     | `submit-form`                                                             | Writer                              |
| `resource`      | `{ "type": "form", "id": "urn:ads:platform:form-service:v1:/forms/abc" }` | Writer                              |
| `correlationId` | Business key, such as the form ID                                         | Writer                              |
| `traceId`       | W3C trace ID, filled in by the SDK                                        | SDK                                 |
| `metadata`      | `{ "templateId": "intake-v2" }` (small, flat, max 4 KB)                   | Writer                              |

One shared shape for every service, mapped to OpenTelemetry and GoA core log field names (for example `traceId` →
`trace_id`), so no service invents its own.

## API

| Method | Path                   | Role         | Notes                                                                                                                             |
| ------ | ---------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/log/v1/entries`      | `log-writer` | Batch of 1 to 500 entries. Platform services pass `tenantId`; tenant writers always write to their own tenant.                    |
| `GET`  | `/log/v1/entries`      | `log-reader` | Filters: `from`, `to`, `service`, `level`, `code`, `resourceType`, `resourceId`, `correlationId`, `traceId`. Paged, newest first. |
| `GET`  | `/log/v1/entries/{id}` | `log-reader` | Another tenant's ID returns 404.                                                                                                  |
| `GET`  | `/log/v1/services`     | `log-reader` | Services that have entries, for the TMW filter.                                                                                   |

- `log-reader` is part of the `tenant-admin` role. `log-writer` goes to service accounts.
- Retention is configuration (`log-service:retention`), like audit-service.
- Other GoA applications can use it the same way as audit-service: a service account with `log-writer` in their own
  realm. Nothing extra is built for them.

## Keeping tenants apart and data safe

- **Tenant comes from the token.** Tenant callers only ever read and write their own tenant. Every query filters on it.
- **Service comes from the token.** A writer can't pretend to be another service.
- **Written for the tenant on purpose.** Services call `diagnostics.*` deliberately. Nothing is copied from operational
  logs automatically.
- **Never in an entry:** request or response bodies, personal information, tokens or secrets, stack traces, internal
  host names, URLs, SQL or pod names.
- **The service checks too:** size limits, flat metadata only, and it rejects keys such as `password`, `token`,
  `authorization`, `email`. The SDK turns an `error` into a safe summary (name, code, HTTP status) and drops its message
  and stack.
- **Rate limit per tenant and service** (as audit-service does), so a loop of errors can't flood the store.

## Storage and volume

- **Postgres, its own database** (`log`) and user on the existing ADSP Postgres server, the same way audit-service has
  `audit`. Separate from value-service's database, so neither slows the other.
- **One table split by day.** Reads use (tenant, time). Clean-up drops whole days, which is cheap.
- **Rough size:** 100 tenants × 2,000 entries a day × 30 days ≈ 6 million rows, about 6 GB. Small for Postgres.
- **Dedicated log platform** (for example Loki per tenant or ClickHouse) isn't worth running now. Because storage sits
  behind the API, we can move later without changing callers.

## What GoA already has

| Capability                                                                                    | What it does                                                                                                                    | Use for tenant diagnostic logs?                   |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| ADSP Grafana, Loki, Tempo, Prometheus (OpenShift)                                             | ADSP's own logs, traces and metrics                                                                                             | Staff only. Stays the place for operational logs. |
| GoA Splunk                                                                                    | Central search for application and operational logs                                                                             | Staff only. No tenant access.                     |
| Microsoft Sentinel                                                                            | Security monitoring of machine and network logs                                                                                 | Security staff only.                              |
| **GoA Log Management Standard v3.0** (Cybersecurity, mandatory) and Application Log Guideline | Rules: Protected B by default, keep application logs at least 1 year, no personal information leaving GoA, standard field names | Follow its field names and rules.                 |

None of them can give a tenant admin a safe view of only their own tenant. So we build the thin ADSP service, and keep
the GoA tools for staff.

## Log viewers considered

| Viewer                         | Verdict                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------- |
| **TMW Service logs page**      | **Start here.** Uses our sign-in and roles; shows only safe entries.                     |
| Grafana (already running)      | For ADSP staff now. A tenant view later only through the CS-5592 tenant Grafana gateway. |
| Splunk                         | GoA staff only.                                                                          |
| OpenSearch Dashboards / Kibana | Good search, but a new cluster to run. No.                                               |
| SigNoz, Seq                    | Another product and licence to run. No.                                                  |

## Risks and open questions

| Risk or question                                                   | What to do                                                                                                                        |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| GoA standard says keep application logs 1 year; we propose 30 days | The full record stays in operational logs. Confirm with Cybersecurity that diagnostic entries count as a tenant convenience copy. |
| A developer writes something unsafe in a message                   | Code review checklist, service-side checks, a short "what to write" guide.                                                        |
| Nobody writes useful entries                                       | Start with two services and a fixed list of codes, then grow.                                                                     |
| Bursts from one tenant                                             | Rate limits and a counter of dropped entries.                                                                                     |
| Trace ID is only in debug logs today                               | Depends on CS-6059 (JSON logs) and CS-6061 (return the trace ID to callers).                                                      |

## Follow-up tickets

1. **Logging Service:** new service built from audit-service's design: API, Postgres database, roles, nightly clean-up,
   OpenAPI, docs.
2. **SDK:** `diagnostics` client that writes the operational log and the diagnostic entry in one call, in batches,
   without slowing the request.
3. **TMW:** Service logs page behind a feature flag, with filters, paging and a copy-trace-ID button.
4. **First adopters:** form-service (submission, PDF and notification failures) and notification-service (delivery
   failures).
5. **Guide:** "What to write in a diagnostic log", with good and bad examples.
6. **Cybersecurity check:** retention and classification of diagnostic entries.

## Out of scope

Replacing Winston, OpenShift logging or audit logging; building a full observability platform; listing every message
each service should write.

## Evidence

- Logger: [libs/adsp-service-sdk/src/utils/logger.ts](../../../libs/adsp-service-sdk/src/utils/logger.ts) (plain text to stdout)
- Logging rules and Loki alerts: [architecture/logging-standards.md](../../../architecture/logging-standards.md), [.openshift/monitoring/README.md](../../../.openshift/monitoring/README.md)
- Grafana, Tempo, Prometheus: [.openshift/observability/README.md](../../../.openshift/observability/README.md)
- Event log in value-service: [docs/services/event-service.md](../../../docs/services/event-service.md#event-log), [values table](../../../apps/value-service/migrations/20200922143800_create_value_tables.js), [index handling over 1 GB](../../../apps/value-service/migrations/20261019120000_add_tenant_timestamp_index.js) (no code in value-service deletes values)
- Audit service design: [docs/services/audit-service.md](../../../docs/services/audit-service.md)
- Observability direction: [CS-5592 proposal](https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5236949050)
- GoA logging standard summary: [MHA-CIP Structured Logging Standard](https://goa-dio.atlassian.net/wiki/spaces/MHACIP/pages/5230428267)
