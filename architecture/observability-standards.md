# Observability standards

Use the [onboarding guide](../docs/platform/observability.md) for setup, worked examples and acceptance checks. These rules apply equally to handwritten and generated services.

## Choose the boundary

| Workload | Instrumentation | Destination and ownership |
| --- | --- | --- |
| ADSP platform service | Import the Node SDK first. Enable both `tracing` and `metrics` in `initializePlatform`, and mount the request handlers once. | The platform team runs the shared collector, Tempo, Prometheus, Thanos, Loki integration and Grafana. Service owners maintain their instruments, dashboards, alerts and runbooks. |
| Other platform workload | Use the official language SDK, default auto-instrumentation and standard `OTEL_*` configuration. | Use the shared collector only from an authorized workload in its namespace. |
| Tenant or external application | Follow the same signal conventions. A tenant Node service uses `initializeService` and its own realm. | The application owner operates its telemetry destination, logs and alerts. Future authenticated ingestion is not permission to use internal OTLP. |
| AI-generated solution | Select the appropriate row above. Supply the [agent instructions](../docs/platform/observability.md#agent-instructions) before generation. | The reviewer applies the [review checklist](../docs/platform/observability.md#review-checklist) and requires evidence from real requests. |

## Signal contracts

- **Traces:** Propagate W3C Trace Context across HTTP and RabbitMQ. Use `service.name`, `service.version`, a replica-specific `service.instance.id` and `deployment.environment`. The Node SDK supplies the first three (its version is currently fixed, not a build identifier); the collector sets the environment. Name server spans `METHOD /route/:parameter`. Set `adsp.tenant.id` to the resolved tenant URN, never a process-wide default for a shared service.
- **Correlation:** The W3C trace ID connects caller, service, logs and event log. Keep `x-correlation-id` separate as a business key; if recorded, use a safe span attribute, never a metric label. The Node SDK returns the trace ID to callers: a `traceresponse` header on traced responses and `traceId` in error bodies. It records `x-correlation-id` on the server span as `adsp.correlation.id`. For verification start with the caller's trace.
- **Metrics:** Use the OTel Metrics API, not a second reporting pipeline. Count committed events, observe duration distributions with units and gauge current state. Retain existing instrument names. Derive the bare `adsp_tenant_id` per measurement. Budget at most 1,000 series per metric per service, including replicas and buckets. For example, 100 tenants, two outcomes and three replicas already produce 600 counter series. Do not multiply this by user, record, form or trace IDs, raw paths or free text.
- **Logs:** Follow the [logging standards](logging-standards.md). Emit line-delimited JSON with `timestamp`, `level`, `message`, `service` and available `trace_id`, `span_id`, `adsp_tenant_id`. Coordinate format changes with Loki rules in the same release. Never capture personal information, credentials, bodies or database statement values in any signal.

## Operational decisions

Keep dashboards in Git. Platform dashboards answer whether the service is up, slow, failing or waiting on a dependency. Tenant viewers receive only approved metrics through the [gateway](../docs/services/tenant-metrics-gateway.md) and [filter](../docs/services/tenant-metrics-filter.md). Shared templates may also appear in platform Grafana. A dashboard variable is not an access control. Logs, traces, platform Grafana and Alertmanager stay platform-only.

Prefer symptom-based metric alerts over log matching. Follow the [alert rules and runbook contract](../.openshift/monitoring/README.md#writing-rules); page only for P1 in production. Verify that the evaluator can see the series and that its Alertmanager routes the notification. A dashboard query or a successfully applied rule does not establish either.

Use full head sampling (`1.0`) outside production. The Node SDK defaults to `1.0`; production tail sampling is a capacity decision, not a service default. Confirm the deployed [stack settings](../.openshift/observability/README.md#retention) before promising history:

| Signal | Repository configuration | Planning constraint |
| --- | --- | --- |
| Metrics | Prometheus local: 7 days. Thanos raw: 30 days. Five-minute resolution: 30/30/90 days; hourly: 90/90/395 days (Dev/UAT/Prod). | Do not treat downsampled data as exact daily rollups. Verify both comparison periods and reconcile new counters against known activity before reporting. |
| Traces | Tempo defaults to 72 hours. | Longer UAT and production windows (7 and 14 days) are proposals, not guarantees. |
| Logs | Managed by cluster operations. | Confirm the production target of at least 30 days with operations. Do not rely on log retention for audit records. |

Design basis: [ADSP Observability Service Proposal, sections 4–5](https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5236949050) and [tenant metrics design](https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5236228124). Use the repository configuration above rather than the proposal's historical deployment snapshot.
