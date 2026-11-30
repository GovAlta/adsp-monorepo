# Backend: Cross\-Tenant Reporting Pipeline

**Parent:** ADSP Unified Workspace  ·  **Area:** Backend  ·  **Epic:** CS-5212  ·  **Status:** DRAFT

# Purpose

The Reporting Pipeline provides the data foundation for the Reports view — specifically the Platform Analytics tab that answers: *"How many tenants actively use each ADSP service, and how are they trending over time?"*

This is the most technically substantial new component because it requires pre-computed aggregate data with meaningful history. OpenShift's Prometheus retains only \~2 weeks of metrics; to show month-over-month trends and historical adoption, we need a dedicated time-series data store. The chosen approach uses **TimescaleDB continuous aggregates** and a **nightly rollup job** that produces one record per `tenant × service × day`.

## Data Model

### Base Metric: service\_usage (TimescaleDB hypertable)

```sql

-- Existing in Value Service (or to be created)
-- Raw metric events from each ADSP service
CREATE TABLE service_usage (
  time        TIMESTAMPTZ NOT NULL,  -- event timestamp
  tenant_id   TEXT NOT NULL,         -- tenant URN
  service     TEXT NOT NULL,         -- e.g. 'form-service', 'pdf-service'
  metric_name TEXT NOT NULL,         -- e.g. 'submitted', 'generated', 'uploaded'
  value       DOUBLE PRECISION NOT NULL DEFAULT 1,
  labels      JSONB
);
SELECT create_hypertable('service_usage', 'time');
CREATE INDEX ON service_usage (tenant_id, service, time DESC);
```

### Continuous Aggregate: hourly\_service\_rollup

```sql

CREATE MATERIALIZED VIEW hourly_service_rollup
WITH (timescaledb.continuous) AS
SELECT
  time_bucket('1 hour', time) AS bucket,
  tenant_id,
  service,
  COUNT(*) FILTER (WHERE metric_name = 'initiated') AS initiated,
  COUNT(*) FILTER (WHERE metric_name = 'succeeded') AS succeeded,
  COUNT(*) FILTER (WHERE metric_name IN ('failed', 'error')) AS failure_events,
  COUNT(*) FILTER (WHERE metric_name = 'initiated' AND
    NOT EXISTS (SELECT 1 FROM service_usage s2
      WHERE s2.tenant_id = service_usage.tenant_id
      AND s2.service = service_usage.service
      AND s2.metric_name = 'succeeded'
      AND s2.time BETWEEN service_usage.time AND service_usage.time + INTERVAL '1 hour')
  ) AS unreconciled,
  SUM(CASE WHEN metric_name = 'duration_ms' THEN value ELSE 0 END) AS duration_sum,
  COUNT(*) FILTER (WHERE metric_name = 'duration_ms') AS duration_count,
  MAX(CASE WHEN metric_name = 'duration_ms' THEN value ELSE 0 END) AS duration_max,
  COUNT(DISTINCT CASE WHEN metric_name = 'resource_accessed' THEN (labels->>'resource_id') END) AS distinct_resources
FROM service_usage
GROUP BY bucket, tenant_id, service
WITH NO DATA;

SELECT add_continuous_aggregate_policy('hourly_service_rollup',
  start_offset => INTERVAL '3 hours',
  end_offset => INTERVAL '1 hour',
  schedule_interval => INTERVAL '1 hour');
```

### Daily Rollup: daily\_service\_rollup

```sql

-- Nightly job (2 AM) produces one record per tenant × service × day
CREATE TABLE daily_service_rollup (
  day               DATE NOT NULL,
  tenant_id         TEXT NOT NULL,
  service           TEXT NOT NULL,
  initiated         BIGINT NOT NULL DEFAULT 0,
  succeeded         BIGINT NOT NULL DEFAULT 0,
  failure_events    BIGINT NOT NULL DEFAULT 0,
  unreconciled      BIGINT NOT NULL DEFAULT 0,
  duration_sum      DOUBLE PRECISION NOT NULL DEFAULT 0,
  duration_count    BIGINT NOT NULL DEFAULT 0,
  duration_max      DOUBLE PRECISION NOT NULL DEFAULT 0,
  distinct_resources BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, tenant_id, service)
);
CREATE INDEX ON daily_service_rollup (tenant_id, service, day DESC);
CREATE INDEX ON daily_service_rollup (service, day DESC);  -- for platform-wide queries
```

## Service "Active" Definition (per Service)

A tenant is counted as "actively using" a service only when the following activity threshold is met in the period:

| Service | Active Definition | Metric Signal |
| --- | --- | --- |
| Form Service | At least 1 form submission in period | `form:submitted` |
| PDF Service | At least 1 PDF generated in period | `pdf-service:pdf-generated` |
| File Service | At least 1 file uploaded in period | `file-service:file-uploaded` |
| Notification Service | At least 1 notification sent in period | `notification-service:notification-sent` |
| Calendar Service | At least 1 appointment booked in period | `calendar-service:appointment-booked` |
| Directory Service | At least 1 directory lookup in period | `directory:entry-resolved` |
| Configuration Service | At least 1 configuration read/write in period | `configuration:configuration-updated` |
| Push Service | At least 1 event pushed via WebSocket in period | `push:event-pushed` |
| Value Service | At least 1 value recorded in period | `value:value-recorded` |

## Platform Metric Query API (New Value Service Endpoint)

This is a new capability on the existing Value Service, gated by the `platform:metrics-reader` role:

```typescript

// New endpoint: GET /value/v1/platform/values/service-usage/metrics
// Role: platform:metrics-reader (service account token or user token with that role)
// Query params: ?interval=30d&services=form-service,pdf-service&tenants=all

interface PlatformMetricsResponse {
  interval: { start: string; end: string };
  services: ServiceMetricsSummary[];
}

interface ServiceMetricsSummary {
  service: string;
  activeTenants: number;          // distinct tenant_id with initiated > 0
  totalTenants: number;           // all known tenants
  adoptionPercent: number;        // activeTenants / totalTenants * 100
  totalInitiated: bigint;
  totalSucceeded: bigint;
  successRate: number;            // totalSucceeded / totalInitiated * 100
  totalFailures: bigint;
  avgDurationMs: number | null;
  dailySeries: DayBucket[];       // for sparkline rendering (last 30 days)
  newTenantsThisMonth: number;    // tenants with first activity in current month
}

interface DayBucket {
  day: string;                    // ISO date
  initiated: number;
  succeeded: number;
  activeTenantCount: number;
}
```

## Nightly Rollup Job

```typescript

// apps/unified-workspace-service/src/metrics/rollupJob.ts
// Scheduled via ADSP platform cron / OpenShift CronJob at 02:00 daily
export async function runDailyRollup(db: Pool, logger: Logger): Promise<void> {
  const yesterday = format(subDays(new Date(), 1), 'yyyy-MM-dd');
  logger.info({ day: yesterday }, 'Starting daily service usage rollup');

  const result = await db.query(`
    INSERT INTO daily_service_rollup
      (day, tenant_id, service, initiated, succeeded, failure_events, 
       unreconciled, duration_sum, duration_count, duration_max, distinct_resources)
    SELECT
      $1::DATE AS day,
      tenant_id,
      service,
      SUM(initiated) AS initiated,
      SUM(succeeded) AS succeeded,
      SUM(failure_events) AS failure_events,
      SUM(unreconciled) AS unreconciled,
      SUM(duration_sum) AS duration_sum,
      SUM(duration_count) AS duration_count,
      MAX(duration_max) AS duration_max,
      SUM(distinct_resources) AS distinct_resources
    FROM hourly_service_rollup
    WHERE bucket >= $1::DATE
      AND bucket < ($1::DATE + INTERVAL '1 day')
    GROUP BY tenant_id, service
    ON CONFLICT (day, tenant_id, service)
    DO UPDATE SET
      initiated = EXCLUDED.initiated,
      succeeded = EXCLUDED.succeeded,
      failure_events = EXCLUDED.failure_events,
      unreconciled = EXCLUDED.unreconciled,
      duration_sum = EXCLUDED.duration_sum,
      duration_count = EXCLUDED.duration_count,
      duration_max = EXCLUDED.duration_max,
      distinct_resources = EXCLUDED.distinct_resources
  `, [yesterday]);

  logger.info({ day: yesterday, rows: result.rowCount }, 'Daily rollup complete');
}
```

## Implementation Roadmap (Phased)

| Phase | Deliverable | Prerequisite |
| --- | --- | --- |
| **Phase 1** | TimescaleDB hypertable + continuous aggregates for hourly rollup | TimescaleDB provisioned in ADSP cluster |
| **Phase 2** | Each ADSP service emits standardized `service_usage` events (initiated/succeeded/failed) | Phase 1; agreement on event names per service |
| **Phase 3** | Nightly rollup job + `daily_service_rollup` table | Phase 1 + 2 (at least some services emitting) |
| **Phase 4** | Platform metric query API endpoint on Value Service | Phase 3 |
| **Phase 5** | Workspace-service metrics proxy + Reports view in frontend | Phase 4 |

## Suggested Stories

| Story | Points | Notes |
| --- | --- | --- |
| Provision TimescaleDB in ADSP platform (or confirm existing instance) | 2 | Infrastructure task; may already exist for other services |
| Create `service_usage` hypertable and `hourly_service_rollup` continuous aggregate | 3 | DB schema work in Value Service |
| Create `daily_service_rollup` table and nightly rollup job (OpenShift CronJob) | 5 | Includes idempotent upsert for safe re-runs |
| Instrument form-service to emit standardized service\_usage events | 3 | First service to instrument; establishes pattern |
| Instrument pdf-service, file-service, notification-service to emit service\_usage events | 5 | Three services; each \~1-2 points |
| Implement platform metric query API on Value Service (`platform:metrics-reader` role gate) | 8 | New endpoint; aggregates from daily\_service\_rollup |
| Implement workspace-service metrics proxy (`/api/metrics/platform`) | 3 | Calls value-service; adds Redis caching |
| Write unit tests for rollup job (edge cases: missing data, re-runs) | 3 |  |
| Write integration tests for platform metric query API | 3 | Include tests for missing role returning 403 |
