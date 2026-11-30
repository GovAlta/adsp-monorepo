# Requirements: ADSP Service Metrics Reporting



## Purpose

The ADSP team needs to understand more about how their services are being used. We already collect most of the information needed to report on this, however the problem is not primarily a lack of metrics, it’s that the existing metrics:

- are expensive to aggregate over longer periods;
- are normally queried one tenant at a time;
- do not provide a simple historical record of tenant/service activity; and
- are not presented in a way that makes platform usage easy to understand.

The goal of this work is to turn the existing service metrics into a small, understandable reporting capability in TMW.  At a high level, the reporting page should be able to answer questions such as:

- How many tenants are actively using ADSP?
- Which ADSP services are being used?
- How many tenants use each service?
- How much activity is each service processing?
- Which tenants are new to a service?
- Which tenants have stopped using a service?
- How is service usage changing over time?
- Are configured resources actually being used?
- Where meaningful, what percentage of work successfully completes?

The reporting capability should favour understandable product information over low-level operational telemetry.

## High-Level Design

The overall flow is:

```text
Existing ADSP service metrics
            │
            ▼
TimescaleDB continuous aggregates
            │
            ▼
Value Service metric APIs
            │
            ├──────────────► Platform-wide metric queries
            │
            ▼
Nightly tenant/service rollup process
            │
            ▼
Daily tenant/service usage history
            │
            ▼
Reporting APIs
            │
            ▼
TMW ADSP Reporting page
```

Each layer solves a different problem.

## 1. Existing Metrics

ADSP services already emit metrics representing activity, outcomes and operational behaviour.

Examples include:

```text
PDF
    generation queued
    PDF generated
    generation failed
    generation duration

Form
    form created
    form submitted
    form entry duration

Notification
    notification generated
    notification sent
    notification send failed
```

Different services naturally measure different things. The reporting implementation should not attempt to force every service into an identical measurement model. For example:

- PDF has a meaningful initiated/succeeded/failure lifecycle.
- Form has meaningful started/submitted and completion-duration information.
- Calendar has activity, but does not have a meaningful success/failure lifecycle.

The reporting layer should preserve those differences rather than inventing metrics simply to make every service look the same.

## 2. Continuous Aggregates

### Problem

The existing Value Service metric APIs calculate interval aggregates when data is read. For longer periods, this can become expensive. During the metrics investigation, a one-month metric query for a single tenant/service exceeded the gateway timeout. Platform-wide reporting will query considerably more data, so the existing aggregation mechanism must first be made more efficient.

### Solution

Use TimescaleDB continuous aggregates to maintain pre-calculated interval summaries.

Conceptually:

```text
Raw metrics

Aug 23 09:01   autotest   pdf-generated   1
Aug 23 09:04   autotest   pdf-generated   1
Aug 23 09:08   autotest   pdf-generated   1
       ...
              │
              ▼
Timescale continuous aggregate
              │
              ▼
Aug 23   autotest   pdf-generated   count = 235
```

TimescaleDB maintains these summaries as metric data is added. The Value Service can therefore read pre-calculated interval values rather than repeatedly scanning and aggregating the underlying metric history.

### Required intervals

Existing supported intervals should continue to be available. A calendar-month aggregate will also be added to support monthly reporting. Historical metric data must be included when the continuous aggregates are introduced.

## 3. Existing Metric API Uses the Aggregates

Once the continuous aggregates exist, the existing Value Service metric API will be changed to read from them. For example:

```text
/value/v1/{namespace}/values/{name}/metrics
```

The external behaviour of existing queries should remain substantially unchanged. The difference is internal:

```text
Before

API
 │
 ▼
raw metric history
 │
 ▼
aggregate on every request
```

becomes:

```text
After

API
 │
 ▼
pre-calculated Timescale aggregate
```

The API will also support the new monthly interval. 

## 4. Platform-Scoped Metric Queries

### Problem

Existing metric APIs operate within a tenant context. Platform reporting needs to ask questions such as:

> How many PDFs did every tenant generate in August?

without issuing a separate request for every tenant.

### Solution

Provide a platform-scoped metric query that returns metric data across tenants. For example, conceptually:

```text
tenant-a   August   pdf-generated   8,412
tenant-b   August   pdf-generated   3,721
tenant-c   August   pdf-generated     835
...
```

Each result must include the tenant identifier.

### Authorization

Cross-tenant metric access is a privileged platform capability. It will require a dedicated Value Service platform-metrics reader role, separate from the existing tenant metric reader role. The existing reader role must not provide access to platform-scoped data. The platform query will return all matching tenant data in a single response. Existing `top` and `after` paging parameters will not limit platform-scoped queries. The expected number of tenants is small enough that pagination would add complexity without providing useful benefit.

## 5. Daily Tenant/Service Rollup

Continuous aggregates answer questions such as:

> How many PDFs were generated last month?

They are less convenient for historical usage questions such as:

> When did this tenant first begin using PDF?

or:

> Which tenants used Form last month but have not used it this month?

To support these questions, ADSP will maintain a simple daily tenant/service usage history.

### Scheduled process

A scheduled background process will run once per day, approximately at 2:00 AM. It will process the previous completed day.  For each tenant and service, it will read the existing platform metric data and write one daily rollup record. Conceptually:

```text
tenant: autotest
service: pdf-service
day: 2026-08-23

initiated: 242
succeeded: 235
failure_events: 8
unreconciled: 7

duration_sum: 681.3
duration_count: 235
duration_max: 11.4

distinct_resources: 6
```

The process should be safe to rerun for a particular date without creating duplicate records. Because this reporting information is not mission-critical transactional data, the initial implementation will favour simplicity over attempting to reconcile every possible late-arriving metric. If necessary, a day can be rerun manually.

### Why this is application logic

Different services use different metric names. For example:

```text
PDF generation queued  → initiated
PDF generated          → succeeded

Form created           → initiated
Form submitted         → succeeded

Notification generated → initiated
Notification sent      → succeeded
```

The scheduled process therefore needs a mapping between each service's existing metrics and the common rollup fields.  This mapping is an implementation detail of the rollup process; it does not imply a new user-configurable ADSP feature.

## 6. Rollup Data

One record will exist for:

```text
tenant × service × day
```

The common fields are:

| Field | Purpose |
| --- | --- |
| `day` | Completed calendar day represented by the record |
| `tenant` | Tenant responsible for the activity |
| `service` | ADSP service represented by the record |
| `initiated` | Number of work items started |
| `succeeded` | Number of work items reaching the successful/completed state |
| `failure_events` | Number of failure attempts recorded |
| `unreconciled` | Initiated work that did not reach the successful state |
| `duration_sum` | Total duration of measured work |
| `duration_count` | Number of duration observations |
| `duration_max` | Longest measured duration |
| `distinct_resources` | Number of configured resources actually used |

Not every field applies to every service. Where a field does not conceptually apply, it should be `null`. Where it applies but no activity occurred, it should be `0`. For example:

```text
Calendar failure_events = null
PDF failure_events on a clean day = 0
```

### Failure events

A failure attempt is not necessarily a permanently failed work item. For example:

```text
14 notifications generated
14 notifications sent
3 send-failed events
```

All 14 notifications ultimately succeeded. Therefore:

```text
unreconciled = MAX(initiated - succeeded, 0)
```

Failure events remain a separate value.

### Duration values

Do not store only an average duration. Store:

```text
duration_sum
duration_count
duration_max
```

This allows later aggregation to calculate a mathematically correct average:

```text
SUM(duration_sum) / SUM(duration_count)
```

## 7. Historical Rollup Data

When the rollup feature is introduced, existing metric history should be processed so that reporting does not begin only from the deployment date. This historical population allows ADSP to determine information such as:

```text
first active date
last active date
```

for existing tenant/service combinations. The same transformation logic used by the daily process should be used for historical population.

## 8. Reporting APIs

Once daily rollup data exists, APIs can expose the information needed by TMW. These APIs should provide business-oriented information rather than requiring TMW to understand individual service metric names. Examples include:

```text
Active PDF tenants this month
12

New PDF tenants this month
3

PDF tenants active last month but not this month
2
```

The API layer can also combine rollup information with the platform metric aggregates. For example:

```text
Active tenants        ← rollup data
PDFs generated        ← monthly metric aggregate
Success rate          ← metric aggregate
New tenants           ← rollup history
```

The exact API design can be determined in a later ticket once the stored information is available.

## 9. TMW Reporting Page

The final consumer of this work is a reporting page in TMW.  The page should explain, at a glance, how ADSP is being used.

### Platform summary

Example:

```text
Active tenants        31
New tenants             4
People signing in   1,284
Typical tenant      4 services
```

### Service reporting

The primary view should present something similar to:

| Service | Active tenants | % of ADSP tenants | New this month | Activity | Outcome |
| --- | --- | --- | --- | --- | --- |
| PDF | 12 | 39% | 3 | 40,218 PDFs generated | 99.7% success |
| Form | 18 | 58% | 2 | 9,421 forms submitted | 76% completion |
| Notification | 21 | 68% | 4 | 83,190 notifications sent | 99.8% delivered |
| File | 17 | 55% | 1 | 31,291 uploads | — |
| Calendar | 6 | 19% | 0 | 3,112 events | — |

An outcome should only be shown where the service has a meaningful outcome. Calendar, for example, should not be given an artificial success rate.

### Service details

Selecting a service can expose additional information such as:

```text
PDF

12 active tenants
39% of ADSP tenants

40,218 PDFs generated
99.7% generation success

26 of 41 configured templates used
```

Operational information such as latency and failure details may also be available, but should not dominate the main reporting view.

## 10. What “Active” Means

Configured resources do not automatically mean that a service is actively being used.

Examples:

```text
PDF          at least one PDF generated
Notification at least one notification sent
Form         at least one form submitted
File         at least one file uploaded
Task         at least one task completed or cancelled
Calendar     at least one calendar event created or updated
```

A tenant that configured a PDF template six months ago but generated no PDFs this month should not be counted as an active PDF tenant this month. Configured-but-unused resources can be reported separately.

## 11. New, Returning and Dormant Tenants

The daily rollup makes it possible to identify changes in service usage over time. For example:

### New

A tenant whose first active day for a service falls within the reporting period.

### Returning

A tenant that has used the service previously, stopped for a period, and subsequently resumed activity. The exact inactivity period defining “returning” can be determined later.

### Dormant

A tenant that previously used the service but has not used it for a defined period. The definition of how long a tenant must be inactive before being considered dormant will be determined separately. The rollup stores the history required to answer these questions without repeatedly scanning the original metrics.

## 12. Data Freshness

Daily rollup information will normally be available the day after the activity occurs. For example:

```text
Activity on August 23
        │
        ▼
Rollup process runs ~2:00 AM August 24
        │
        ▼
August 23 usage becomes available to reporting
```

This is intentional. The reporting capability is intended for product and adoption analysis rather than real-time operational monitoring. Operational systems such as Prometheus/Grafana remain the appropriate source for real-time service health information.

## 13. Implementation Roadmap

The work should proceed in layers.

### Create metric continuous aggregates

- Create and populate the TimescaleDB continuous aggregates, including historical data. 
- No API behaviour changes yet.

### Use aggregates in the existing metric API

- Change the existing Value Service metric API to read from the continuous aggregates.
- Add the monthly interval.
- Compare API performance with the baseline captured before the change.

### Add platform-scoped metric queries

- Allow specifically authorized ADSP users to retrieve a metric across all tenants in a single request.
- Introduce a dedicated platform metrics reader role.

### Create the daily tenant/service rollup process

- Create the scheduled nightly process.
- Normalize service-specific metrics into one daily tenant/service record.
- Populate historical rollup data.

### Expose rollup/reporting data

- Provide APIs that expose the daily tenant/service history and derived reporting information needed by TMW.

### Add the TMW reporting page

- Build the user-facing reporting experience using the platform metrics and daily rollup information.
- Start with the services that provide the clearest usage story:
    - PDF
    - Form
    - Notification
- Additional services can then be added using the same reporting infrastructure.

## 14. Design Principles

### Keep reporting understandable

The page should answer business questions rather than expose metric implementation details.

Prefer:

> 12 tenants generated PDFs this month.

over:

> `pdf-service:pdf-generated:count = 40218`

### Do not invent comparable metrics where none exist

Services have different purposes and different measurement models. Not every service needs:

- an initiated value;
- a completion value;
- a failure rate; or
- a duration.

### Preserve mathematical correctness

- Do not average averages.
- Retain sums and counts where later aggregation is required.

### Prefer useful accuracy over unnecessary complexity

These reports support platform planning and adoption analysis. They are not financial transaction records or other mission-critical accounting data.The design should therefore favour simple and understandable processing over complex mechanisms intended to eliminate every possible late or missing metric.

### Keep operational monitoring separate

Prometheus, Grafana and tracing remain responsible for immediate operational health. The TMW reporting page is only intended to show:

- What is ADSP being used for, by whom, and how is that changing?

## Summary

This work is building a reporting pipeline, not a new metrics collection system. ADSP already has most of the raw information. The implementation progressively makes that information:

```text
faster to query
      ↓
available across tenants
      ↓
easy to summarize historically
      ↓
available through reporting APIs
      ↓
understandable to people in TMW
```

The end result should allow someone to understand ADSP usage without needing to understand Value Service, TimescaleDB, Event Service metric names, or the underlying architecture.
