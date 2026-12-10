# Diagnostic Logs PoC — Option E

Proof of concept for the Loki-based diagnostic logging path described in the
[CS-5541 spike](https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5239898146).

**Goal:** demonstrate that OTel logs can carry a tenant resource attribute through the existing
collector, fan out to per-tenant Loki streams, and be read back through Grafana — with zero code
in a new Logging Service.

**Deployed in `adsp-dev`:**

| URL | Description |
|---|---|
| `https://diagnostic-logs-poc-adsp-dev.apps.aro-01.int.gov.ab.ca` | Demo app |
| `https://grafana-adsp-dev.apps.aro-01.int.gov.ab.ca/d/adsp-otel-demo` | Dashboard |

---

## Architecture

```
Demo app (Node.js)
  │  OTel LoggerProvider, resource.adsp.tenant_id = <tenant URN>
  │  log attributes: adsp.diagnostic=true, adsp.code, adsp.operation
  ▼
otel-collector (existing, port 4318)
  │  filter/diagnostic-logs   → drops records where adsp.diagnostic != "true"
  │  filter/loki-tenant-a     → pipeline for tenant-a: drops non-tenant-a records
  │  filter/loki-tenant-b     → pipeline for tenant-b: drops non-tenant-b records
  │  otlphttp/loki-tenant-a   → POST /otlp  X-Scope-OrgID: tenant-a
  │  otlphttp/loki-tenant-b   → POST /otlp  X-Scope-OrgID: tenant-b
  ▼
loki-poc (new, auth_enabled: true, /otlp OTLP endpoint)
  │  tenant-a stream: {service_name, adsp_code, adsp_operation, ...}
  │  tenant-b stream: same, fully isolated
  ▼
Grafana (existing)
  │  Loki (tenant-a) datasource  X-Scope-OrgID: tenant-a
  │  Loki (tenant-b) datasource  X-Scope-OrgID: tenant-b
  ▼
Dashboard: /d/adsp-otel-demo
```

**Key properties demonstrated:**

- Tenant isolation is enforced by the collector (per-tenant filter processors + static
  `X-Scope-OrgID` headers). A service cannot accidentally write to another tenant's stream.
- `adsp.diagnostic=true` acts as a curation gate — only intentional entries reach Loki.
- `adsp.code` and `adsp.operation` are stored as structured metadata and queryable via `| json`.
- The API boundary is the OTel SDK call; the pipeline is completely transparent to service code.

**Why `otlphttp` instead of `lokiexporter`:** The `lokiexporter` was removed from
`otelcol-contrib` after v0.113.0. Loki 3.x natively supports OTLP ingest at `/otlp`, making the
exporter redundant. Two `otlphttp` exporters with per-pipeline filter processors replace it while
keeping full multi-tenancy.

---

## Files

```
samples/diagnostic-logs-poc/
├── README.md                   ← this file
├── package.json                ← OTel logs SDK deps (@opentelemetry/sdk-logs, api-logs, resources 2.x)
├── tsconfig.json
├── Dockerfile                  ← multi-stage: node:20-alpine build + runtime
├── openshift.yml               ← Deployment + Service + Route (adsp-dev only)
└── src/
    ├── telemetry.ts            ← OTel LoggerProvider per tenant, writeDiagnostic()
    ├── server.ts               ← Express API + static serving
    └── public/
        └── index.html          ← demo UI

.openshift/observability/
├── loki-poc.yml                ← Loki OpenShift template (adsp-dev only)
├── dashboards/
│   └── adsp-otel-demo.json     ← Grafana dashboard (uid: adsp-otel-demo)
└── observability-stack.yml     ← modified: logs pipeline + otlphttp exporters + Grafana datasources
```

---

## How the pipeline works

```
writeDiagnostic('tenant-a', {
  code: 'pdf.template-not-found',
  message: 'PDF template "intake-v2" was not found.',
  operation: 'submit-form',
})

OTel LogRecord emitted:
  resource.service.name    = "diagnostic-logs-poc"
  resource.adsp.tenant_id  = "urn:ads:platform:tenant-service:v2:/tenants/tenant-a"
  attributes.adsp.diagnostic = "true"
  attributes.adsp.code       = "pdf.template-not-found"
  attributes.adsp.operation  = "submit-form"
  body                       = "PDF template 'intake-v2' was not found."

Collector filter/diagnostic-logs:  adsp.diagnostic == "true" → KEEP ✓

logs/tenant-a pipeline:
  filter/loki-tenant-a:   resource.adsp.tenant_id == "...tenant-a" → KEEP ✓
  otlphttp/loki-tenant-a: POST http://loki-poc:3100/otlp
                          X-Scope-OrgID: tenant-a    ← static, cannot be spoofed

Loki routes to tenant "tenant-a" — isolated from "tenant-b"

logs/tenant-b pipeline sees the same record:
  filter/loki-tenant-b:   resource.adsp.tenant_id != "...tenant-b" → DROP ✗

Grafana "Loki (tenant-a)" datasource sends X-Scope-OrgID: tenant-a on every query
  → {service_name="diagnostic-logs-poc"} returns only this tenant's stream
```

---

## Deploying from scratch

### Prerequisites

- `oc` CLI authenticated with `edit` in `adsp-dev` and ImageStream write in `adsp-build`
- No Docker Desktop needed — image is tagged directly from Docker Hub via `oc tag`

### Step 1 — Import the Loki image

```bash
# Tag Loki 3.3.4 from Docker Hub directly into the adsp-build ImageStream
oc tag -n adsp-build --source=docker docker.io/grafana/loki:3.3.4 loki-poc:dev --reference-policy=local

# Verify the import completed
oc get istag -n adsp-build loki-poc:dev
```

### Step 2 — Deploy Loki

```bash
oc process -f .openshift/observability/loki-poc.yml \
  -p NAMESPACE=adsp-dev \
  -p INFRA_NAMESPACE=adsp-build \
  -p LOKI_IMAGE=docker.io/grafana/loki:3.3.4 \
  | oc apply -n adsp-dev -f -

oc rollout status deployment/loki-poc -n adsp-dev
oc exec -n adsp-dev deploy/loki-poc -- wget -qO- http://localhost:3100/ready
# → ready
```

### Step 3 — Apply collector and Grafana changes

The `observability-stack.yml` now includes the `logs/tenant-a` and `logs/tenant-b` pipelines and
the two `otlphttp/loki-*` exporters. Apply it and restart the affected deployments:

```bash
oc process --local -o yaml \
  -f .openshift/observability/observability-stack.yml \
  --param-file .openshift/environments/dev/observability-stack.env \
  -p ENVIRONMENT_NAME=dev -p NAMESPACE=adsp-dev \
  -p INFRA_NAMESPACE=adsp-build -p IMAGE_TAG=dev \
  | oc apply -n adsp-dev -f -

oc rollout restart deployment/otel-collector deployment/grafana -n adsp-dev
oc rollout status  deployment/otel-collector deployment/grafana  -n adsp-dev
```

### Step 4 — Apply the Grafana dashboard

```bash
# From the repo root:
tools/observability/apply-dashboards.sh adsp-dev
oc rollout restart deployment/grafana -n adsp-dev
```

Dashboard URL: `https://grafana-adsp-dev.apps.aro-01.int.gov.ab.ca/d/adsp-otel-demo`

### Step 5 — Build and deploy the demo app

```bash
# Create the BuildConfig (once only), adding resource limits for the namespace quota:
oc new-build --name=diagnostic-logs-poc --binary --strategy=docker -n adsp-dev
oc patch bc diagnostic-logs-poc -n adsp-dev --type=json -p='[
  {"op":"add","path":"/spec/resources","value":{"requests":{"cpu":"200m","memory":"512Mi"},"limits":{"cpu":"1000m","memory":"1Gi"}}}
]'

# Build from this directory (upload is slow on VPN — expect ~3 minutes):
oc start-build diagnostic-logs-poc --from-dir=samples/diagnostic-logs-poc -n adsp-dev

# Wait for the build to complete:
oc logs build/diagnostic-logs-poc-1 -n adsp-dev --follow

# Deploy:
oc apply -n adsp-dev -f samples/diagnostic-logs-poc/openshift.yml
oc set env deployment/diagnostic-logs-poc \
  GRAFANA_URL=https://grafana-adsp-dev.apps.aro-01.int.gov.ab.ca \
  -n adsp-dev

# Get the app URL:
oc get route diagnostic-logs-poc -n adsp-dev -o jsonpath='{.spec.host}'
```

---

## Verifying end-to-end

### From the demo app UI

1. Open `https://diagnostic-logs-poc-adsp-dev.apps.aro-01.int.gov.ab.ca`
2. Click "Submit form — missing PDF template" for `tenant-a`
3. Click "Send notification — delivery failed" for `tenant-b`

### From the Grafana dashboard

1. Open `https://grafana-adsp-dev.apps.aro-01.int.gov.ab.ca/d/adsp-otel-demo`
2. Set the **Tenant** dropdown to `Loki (tenant-a)` → see only tenant-a entries
3. Switch to `Loki (tenant-b)` → see only tenant-b entries

### Direct Loki isolation proof

```bash
# tenant-a data via tenant-a header — returns entries
oc exec -n adsp-dev deploy/loki-poc -- wget -qO- \
  --header='X-Scope-OrgID: tenant-a' \
  'http://localhost:3100/loki/api/v1/query_range?query=%7Bservice_name%3D%22diagnostic-logs-poc%22%7D&limit=5'

# Same query with tenant-b header — returns empty result array
oc exec -n adsp-dev deploy/loki-poc -- wget -qO- \
  --header='X-Scope-OrgID: tenant-b' \
  'http://localhost:3100/loki/api/v1/query_range?query=%7Bservice_name%3D%22diagnostic-logs-poc%22%7D&limit=5'
```

---

## OTel SDK notes

The demo app uses OTel Logs SDK 2.x (`@opentelemetry/sdk-logs`, `@opentelemetry/api-logs`,
`@opentelemetry/resources@2.x`). These packages changed their API between 1.x and 2.x:

| Change | 1.x | 2.x |
|---|---|---|
| `SeverityNumber` | `@opentelemetry/sdk-logs` | `@opentelemetry/api-logs` |
| Creating a resource | `new Resource({...})` | `resourceFromAttributes({...})` |
| Adding a processor | `provider.addLogRecordProcessor(new BatchLogRecordProcessor(exporter))` | `processors: [new BatchLogRecordProcessor({ exporter })]` in constructor |

---

## Known limitations (PoC → production gaps)

| Limitation | Production fix |
|---|---|
| Short tenant IDs (`tenant-a`) instead of real URNs | The collector filter expressions use the full URN; demo app `TENANT_URNS` map sets it correctly |
| Two hard-coded pipelines (one per tenant) | Routing connector or gateway-side fan-out; or Loki's native multi-tenancy via a trusted proxy |
| One `LoggerProvider` per tenant (not scalable at high tenant counts) | Set `adsp.tenant_id` as a log attribute per request; promote to resource in the collector |
| Loki single-binary with filesystem storage | Loki distributed mode with Azure Blob |
| Two hard-coded Grafana datasources | Per-tenant datasource provisioning from a template, or Grafana's multi-tenant proxy |
| `secureJsonData` headers reload on Grafana restart | Use Grafana's secret store |
| No trace IDs in the demo app entries | Add OTel trace SDK alongside the logs SDK |
