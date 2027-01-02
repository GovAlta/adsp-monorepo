---
layout: page
title: Observability onboarding
parent: Platform development
---

# Observability onboarding

Use OpenTelemetry (OTel) to follow a request from its caller to a service, find its logs and measure what the service actually did. This walkthrough adds telemetry to a new `permit-service`. Substitute your service name, API prefix and business outcome throughout.

| Workload | Where to start |
| --- | --- |
| ADSP platform service using the Node SDK | Follow steps 1–5. The platform runs the collector, storage and Grafana. |
| Other platform application | Use the [language-independent setup](#other-applications), then steps 3–5. |
| Tenant or external application | Use the [language-independent setup](#other-applications) with your own approved destination. Tenant Grafana is for reading ADSP usage, not sending data. |
| AI-generated solution | Choose the same path as a human developer. Give the agent the [instructions](#agent-instructions) and check its work against the [review checklist](#review-checklist). |

## 1. Configure the platform service

Start with a working Express API and its normal service account, authentication and deployment configuration. For a new project, `npx nx g workspace-plugin:adsp-service` supplies the [Node SDK scaffold](platform-node-sdk.md). The example uses `CLIENT_ID=urn:ads:platform:permit-service` and the `/permit` API prefix.

1. In `.openshift/configuration/permit-service.yml`, add `OTEL_EXPORTER_OTLP_ENDPOINT: http://otel-collector:4318` under the service ConfigMap's `data`. This is the **base** OTLP/HTTP URL; the SDK appends `/v1/traces` and `/v1/metrics`.
2. Check that the Deployment loads that ConfigMap through `envFrom` and the pod has `component: api` (or `job` for a worker). The collector accepts these workloads in its own namespace only. Use the normal ConfigMap rollout process; existing processes do not reload environment variables.
3. Add `OTEL_EXPORTER_OTLP_ENDPOINT: envalid.str({ default: '' }),` to the `cleanEnv` schema in `src/environments/environment.ts`. An empty endpoint disables export for local development. For a local collector, set the variable in the launching process before Node starts.

## 2. Wire the SDK once

Keep `@abgov/adsp-service-sdk` first in `src/main.ts`, before Express, database or messaging imports. The SDK patches modules as they load, before `initializePlatform` runs. Extend the scaffold's existing import and initialization; keep the service's registration fields, logger and authorization rules.

```typescript
import { AdspId, initializePlatform, TENANT_METRIC_LABEL, toTenantMetricLabel } from '@abgov/adsp-service-sdk';
```

Inside `initializeApp`, use the same endpoint for **both** signals:

```typescript
const serviceId = AdspId.parse(environment.CLIENT_ID);
const endpoint = environment.OTEL_EXPORTER_OTLP_ENDPOINT;
const { coreStrategy, tenantStrategy, healthCheck, traceHandler, metricsHandler, tenantHandler, meterProvider } =
  await initializePlatform(
    {
      serviceId,
      displayName: 'Permit service',
      description: 'Issues permits.',
      accessServiceUrl: new URL(environment.KEYCLOAK_ROOT_URL),
      directoryUrl: new URL(environment.DIRECTORY_URL),
      clientSecret: environment.CLIENT_SECRET,
      tracing: endpoint,
      metrics: endpoint,
    },
    { logger },
  );

passport.use('core', coreStrategy);
passport.use('tenant', tenantStrategy);
app.use(passport.initialize());
app.use(traceHandler);
app.use('/permit', metricsHandler, passport.authenticate(['core', 'tenant'], { session: false }), tenantHandler);
```

Mount the router **after** these handlers. Tracing and timing start before authentication; `tenantHandler` resolves the tenant after authentication. Keep access checks on the routes. The SDK instruments HTTP, Express, Mongoose, PostgreSQL, Redis and amqplib by default. Do not add a second provider. The SDK handles SIGTERM/SIGINT; if your shutdown path exits explicitly, await the returned `shutdownTelemetry()` first.

## 3. Measure a business outcome

HTTP requests are not issued permits. Create the instrument once after initialization. Pass the recording function to the operation that commits the permit, and call it once **after a successful new issue**, not on validation, a dry run, a retry returning an existing permit or a rollback.

```typescript
const issued = meterProvider?.getMeter(serviceId.service).createCounter('adsp.permit.issued', {
  description: 'New permits issued.',
  unit: '{permit}',
});

function recordIssued(tenantId: AdspId) {
  const tenant = toTenantMetricLabel(tenantId);
  if (tenant) issued?.add(1, { [TENANT_METRIC_LABEL]: tenant });
}
```

Use the verified tenant of the saved record, request or job, never a process-wide tenant or an unverified input. The span uses the full tenant URN (`adsp.tenant.id`); `adsp_tenant_id` on metrics and logs is the bare ID. Missing telemetry must not break a request.

Use counters for events, histograms with units for durations and gauges for current state. Budget at most **1,000 series per metric per service** across tenants, replicas, label combinations and histogram buckets. Keep `service.instance.id` unique per replica (the SDK defaults to the pod hostname). Never label a metric with a trace, user, form or record ID, raw URL or free text.

## 4. Verify one request end to end

Use a non-production environment, a test tenant and a caller that propagates W3C `traceparent`. Record the time and the caller's trace ID; the service's `traceresponse` response header also carries it. Use a real API route, not `GET /` or `GET /health`, which the collector filters.

1. **Startup:** Check for both `OpenTelemetry tracing initialized` and `OpenTelemetry metrics initialized`. If either is missing, check the pod environment, SDK import order and initialization warnings. Startup alone does not prove delivery.
2. **Tempo:** In platform Grafana, open **Explore → Tempo** and look up the trace ID. The service span must be a child of the caller, named by method and route template, not an individual permit ID. Follow downstream calls and RabbitMQ consumers where applicable.
3. **Logs:** Search the application's OpenShift logs for the same `trace_id`. Expect one JSON object per line with `timestamp`, `level`, `message`, `service`, and, when available, `span_id` and `adsp_tenant_id`. The SDK uses text in `local` and `development`. Keep bodies, statement values, secrets and personal data out of every signal. Check the event log for the same trace if the operation emits an event.
4. **Metrics:** In **Explore → Prometheus** (the platform Thanos source, not Cluster Prometheus), run the queries below. Allow a metric export interval (60 seconds by default) plus a scrape. Expect a templated route, status and distinct pod IDs. If no data arrives, check the base URL, namespace and pod labels before changing instrumentation.

```promql
http_server_request_count_total{service_name="permit-service"}
adsp_permit_issued_total{service_name="permit-service"}
```

Run each query separately. Issue one permit for each of two test tenants to establish a baseline. After export, record the counters per tenant and pod. Issue two more permits for tenant A and one for B, retry an already completed operation, then try a rejected request. After export, the summed per-pod changes should be **A +2, B +1**, with no increment for the retry or rejection. Use stable pods and a quiet window; repeat after a restart or rollout rather than subtracting across resets. Do not substitute HTTP totals or simulated measurements for usage.

## 5. Ship the operational views

- **Dashboard:** Start with **ADSP Service Telemetry** filtered to the service. Cover availability, latency, failures and slow dependencies. Export any new platform dashboard with a unique kebab-case `uid`, then run `node tools/observability/normalize-dashboard.mjs <exported-file>` to write `.openshift/observability/dashboards/<uid>.json`.
- **Alerts:** Add `.openshift/monitoring/rules/permit-service.yaml` using a neighbouring template. Prefer a sustained user-visible symptom on metrics available to the rule evaluator (`PrometheusRule`), or a Loki `AlertingRule` labelled `loki.grafana.com/rules: 'true'` for log-only failures. Set `service`, `severity` and `namespace`; supply `summary`, `description`, `impact`, `first_steps` and an HTTPS `runbook_url` for each alert. Page only for production P1 incidents. Verify firing and recovery with the owner in a non-paging environment.
- **Tenant reporting:** A tenant label is not permission to publish. Get the metric and labels approved for the [tenant metrics filter](../services/tenant-metrics-filter.md) before adding a shared template in `.openshift/observability/tenant-dashboards/`. Use the filtered data source, a multi-select `tenant` variable on `adsp_tenant_id` and `.+` for All. Verify that only granted tenants appear. Never expose raw logs, traces or platform Grafana to tenants.
- **Service guide:** In `docs/services/permit-service.md` record the metric name, unit, labels, exclusions, dashboard, alert owner, runbook and verified reporting window. Check retention before promising a comparison: local Prometheus keeps seven days and Thanos raw history is configured for 30 days. Downsampled history is not an exact event count.

Validate the relevant files from the repository root with Bash, Node, `oc` and `jq`:

```bash
tools/observability/apply-dashboards.sh --validate
tools/observability/apply-dashboards.sh --validate .openshift/observability/tenant-dashboards
node .openshift/monitoring/alert-settings.js /tmp/alert-settings.env < .openshift/monitoring/tests/alert-settings.json
.openshift/monitoring/render-manifests.sh dev /tmp/alert-settings.env > /dev/null
```

## Other applications

For another language, install its official OpenTelemetry SDK and auto-instrumentation before loading the application. Configure the exporter through standard environment variables. For example, for an authorized internal workload on OTLP/HTTP:

```text
OTEL_SERVICE_NAME=permit-service
OTEL_RESOURCE_ATTRIBUTES=service.version=1.2.0,service.instance.id=permit-service-pod-1
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318
OTEL_TRACES_EXPORTER=otlp
OTEL_METRICS_EXPORTER=otlp
OTEL_LOGS_EXPORTER=none
```

Supply the actual release and a different instance ID per replica. The ADSP collector adds `deployment.environment`; outside ADSP set it on the resource. Write JSON logs to stdout for the hosting environment. Propagate W3C context across HTTP and messaging. Keep `x-correlation-id` as a separate business key, not a substitute trace ID.

Tenant Node services use `initializeService` with their own realm, not `initializePlatform` or `tenantHandler`. Tenant and external applications must **not** target the internal collector. Authenticated tenant OTLP ingestion is planned, not a current endpoint. Until available, use your team's approved telemetry destination, dashboards and alert routing. The [tenant metrics gateway](../services/tenant-metrics-gateway.md) only gives viewers access to approved ADSP usage.

## Agent instructions

- Use OpenTelemetry only. Do not provision another collector or backend. Use `initializePlatform` for ADSP platform services, `initializeService` for tenant Node services or `OTEL_*` for other runtimes. Never point tenant applications at the internal collector.
- Enable auto-instrumentation first. Propagate W3C trace context and name server spans by method and route template.
- Record real outcomes only: counters for events, histograms for durations, gauges for state. Use a unique `service.instance.id` and derive `adsp_tenant_id` from verified context per measurement.
- Bound labels to 1,000 series per metric per service. Exclude personal data, tokens, request bodies and statement values from telemetry. Write JSON logs with trace and span IDs when present.
- Deliver the dashboard, actionable alerts, runbooks and service documentation. Keep tenant access limited to approved, grant-filtered usage metrics.

## Review checklist

- Does Tempo show the new service span under its caller, with a templated name and the same trace ID in JSON logs and any emitted event?
- Do known successes, retries and failures produce the expected metric changes for two tenants across replicas, without fabricated values or duplicate spans?
- Are label combinations within budget, sensitive data absent and tenant IDs taken from verified context rather than user input?
- Can the owner see availability, latency, errors and dependencies, verify alert delivery and recovery, and follow each runbook?
- Are tenant views restricted to approved metrics and granted tenants, and does the requested reporting period fit actual retention?
