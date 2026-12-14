# Observability

This folder contains a Tempo-based tracing stack intended to be run as a
platform capability on OpenShift. Application teams should emit OTLP traces to
the shared collector endpoint and should not deploy their own tracing stack.

Files in this folder:

- `observability-stack.yml`: one-template deployment of Tempo + Collector + Prometheus + Grafana.
- `render-stack.sh`: renders the template for dev, uat or prod with the parameters it is deployed with.
- `dashboards/`: Grafana dashboards provisioned through the `grafana-dashboards` ConfigMap.
- `tenant-dashboards/`: tenant usage dashboards provisioned through the `grafana-tenant-dashboards` ConfigMap
  into the `Tenant Usage` folder; see [Tenant usage dashboards](#tenant-usage-dashboards).

## Topology

Recommended topology per environment:

`services -> otel-collector -> tempo -> grafana`

Run one stack per environment, owned by the platform team.

## Components

`observability-stack.yml` deploys all three components together:

- Tempo with persistent local storage and OTLP ingest (`4317`/`4318`)
- OpenTelemetry Collector with retry queue, batching, environment tagging, and per-pod routing of
  metrics across replicas (see [Replicas and collector replicas](#replicas-and-collector-replicas))
- Grafana with a pre-provisioned Tempo datasource and route
- A Cluster Prometheus datasource for OpenShift cluster monitoring, scoped to the namespace; see
  [Cluster metrics](#cluster-metrics)
- Tenant Grafana, a second Grafana for tenant users, reached only through the tenant metrics gateway; see
  [Tenant Grafana](#tenant-grafana)
- NetworkPolicies that limit who can reach the collector, Prometheus and tenant Grafana; see
  [Network access](#network-access)

Application services should target the collector service, not Tempo directly.

## Deploy

`.github/workflows/observability.yml` deploys the stack and the provisioned dashboards, the same way
`.github/workflows/monitoring.yml` applies alerting:

| Trigger | Deploys |
|---|---|
| Pull request changing the template, `render-stack.sh`, `dashboards/`, `tenant-dashboards/`, `apply-dashboards.sh`, an `observability-stack.env` or the workflow | Nothing. Renders the stack for dev, uat and prod and validates `dashboards/` and `tenant-dashboards/`. |
| Push to `main` changing the template or `render-stack.sh` | Stack to dev, then uat after `Staging-gate` approval. Prod is skipped with a notice. |
| Push to `main` changing `.openshift/environments/<env>/observability-stack.env` | Stack to that environment (dev, or uat after approval). |
| Push to `main` changing `dashboards/`, `tenant-dashboards/` or `apply-dashboards.sh` | Dashboards to dev, then uat after `Staging-gate` approval. Prod is skipped with a notice. |
| Push to `main` changing `.github/workflows/observability.yml` | Stack and dashboards to dev, then uat after `Staging-gate` approval. Prod is skipped with a notice. |
| Manual run (Actions > Observability stack > Run workflow) on `main` | Selected component (`all`, `stack`, or `dashboards`) to the chosen environment. The only way to deploy prod. |

The deploy jobs run in the `Dev`, `Staging` and `Production` GitHub Environments and log in with their
`ARO_SERVER` and `ARO_TOKEN` secrets, the account Delivery CI deploys with. Deploying needs an account
that can update ImageStreams in `adsp-build`, which personal accounts usually cannot.

Before stack deploy jobs, the workflow runs `mirror-images.yml`, which copies the images listed in
`.openshift/mirror/images.json` (Tempo and Grafana) to `ghcr.io/govalta/mirror`. On pull requests it
only checks them; dashboard-only pushes skip image mirroring and stack rollout.

Each deploy job runs the steps for the affected components:

1. If dashboards changed (or `component` is `all`/`dashboards`), resolves the names of the `dashboards` and
   `tenant-dashboards` ConfigMaps from `render-stack.sh <env>` and server dry-runs both with
   `tools/observability/apply-dashboards.sh --dry-run`.
2. If the stack changed (or `component` is `all`/`stack`), renders the template with `render-stack.sh <env>`
   and dry-runs it against `adsp-<env>`.
3. Points the environment's ImageStream tags in `adsp-build` at the source images (`oc tag`), which starts
   their import, and waits for it, failing if an import does not succeed.
4. If dashboards changed (or `component` is `all`/`dashboards`), applies both dashboard ConfigMaps with
   `tools/observability/apply-dashboards.sh`; see [Dashboards](#dashboards). This runs before the stack is
   applied because Grafana reads its optional dashboard volumes when its pod starts: a ConfigMap created
   after Grafana rolls stays empty in the new pod until Grafana restarts again.
5. Applies everything except the ImageStreams and the RoleBinding to `adsp-<env>`, with each Deployment's
   image set to the imported digest so it rolls once.
6. Restarts a Deployment whose ConfigMap changed but whose pods were not replaced by the apply. The
   components, the collector included, read their config only at startup.
7. Waits for every Deployment to roll out and checks that they run the imported images.

It does not back up Grafana's database or tenant Grafana's.

The deploy account has `edit` in `adsp-<env>`, which cannot read or write RoleBindings, so the job skips
RoleBinding `grafana-metrics-view` (see [Cluster metrics](#cluster-metrics)). It exists in dev, uat and
prod. A namespace admin applies it when it is new or changes:

```sh
ENV=dev
.openshift/observability/render-stack.sh $ENV | jq '.items |= map(select(.kind == "RoleBinding"))' | oc apply -n adsp-$ENV -f -
```

### Parameters

`render-stack.sh <env>` renders the template with:

- `ENVIRONMENT_NAME=<env>`, `NAMESPACE=adsp-<env>` and `INFRA_NAMESPACE=adsp-build`.
- `IMAGE_TAG=<env>`. The ImageStreams in `adsp-build` are shared by every environment, so with a shared
  tag such as `latest`, importing a new image for dev would also roll uat and prod through their image
  triggers. Each environment has its own tag instead. For the same reason the workflow sets tags with
  `oc tag` rather than applying the ImageStream objects: applying one environment's ImageStream would
  remove the other environments' tags.
- `.openshift/environments/<env>/observability-stack.env`, which holds the values that differ by
  environment:

| Parameter | dev | uat | prod |
|---|---|---|---|
| `GRAFANA_ROOT_URL` | `https://grafana-adsp-dev.apps.aro-01.int.gov.ab.ca` | `https://grafana-adsp-uat.apps.aro-01.int.gov.ab.ca` | `https://grafana-adsp-prod.apps.aro-01.int.gov.ab.ca` |
| `GRAFANA_OAUTH_*_URL` (core realm) | `access.adsp-dev.gov.ab.ca` | `access-uat.alberta.ca` | `access.alberta.ca` |
| `GRAFANA_DISABLE_LOGIN_FORM` | `true` | `false` | `false` |
| `TENANT_GRAFANA_ROOT_URL` | `https://tenant-metrics-gateway-adsp-dev.apps.aro-01.int.gov.ab.ca` | `https://tenant-metrics-gateway-adsp-uat.apps.aro-01.int.gov.ab.ca` | `https://tenant-metrics-gateway-adsp-prod.apps.aro-01.int.gov.ab.ca` |
| `TENANT_GRAFANA_REPLICAS` | `1` | `1` | `0` |
| CPU requests and limits | reduced | reduced | template defaults |

`GRAFANA_ROOT_URL` is the host OpenShift generates for the `grafana` route. If it is unset, OAuth login
redirects to `localhost`; `render-stack.sh` refuses to render OAuth without https URLs.

`TENANT_GRAFANA_ROOT_URL` is the host OpenShift generates for the `tenant-metrics-gateway` route, which
users reach tenant Grafana through. It has no default, so rendering fails without it. Prod runs no
tenant Grafana pod until the gateway is deployed there (CS-6057).

Grafana credentials and OAuth client credentials are sourced from an existing secret
(`GRAFANA_SECRET_NAME`). The stack template does not generate this secret.

Reference secret manifest:

- `.openshift/configuration/grafana.yml`

### Images

The template imports source images into ImageStreams in `INFRA_NAMESPACE` and
deployments pull from the internal OpenShift registry to avoid direct Docker Hub pulls.
By default, scheduled imports are disabled to minimize upstream registry requests.
Set `IMAGE_IMPORT_SCHEDULED=true` only if you want periodic automatic refreshes.

Source images and registries (the `*_IMAGE` template parameters):

| Component | Source image |
|---|---|
| Tempo | `ghcr.io/govalta/mirror/tempo:2.10.10` (mirror of `docker.io/grafana/tempo:2.10.10`) |
| OpenTelemetry Collector | `ghcr.io/open-telemetry/opentelemetry-collector-releases/opentelemetry-collector-contrib:0.166.0` |
| Prometheus | `quay.io/prometheus/prometheus:v3.16.0` |
| Grafana | `ghcr.io/govalta/mirror/grafana:12.4.16` (mirror of `docker.io/grafana/grafana:12.4.16`); tenant Grafana runs the same image |

Grafana Labs publishes Tempo and Grafana images only on Docker Hub, so they are copied to
`ghcr.io/govalta/mirror` with their digests unchanged and imported from there. To change their version,
update `.openshift/mirror/images.json` and the `*_IMAGE` parameter in the same pull request; the workflow
mirrors the image before importing it and fails validation if the image is not listed. See
`../mirror/README.md`. Upgrading Grafana migrates its database on the `grafana-storage` volume, and tenant
Grafana's on `tenant-grafana-storage`, and cannot be rolled back by changing the image tag; back up
`/var/lib/grafana/grafana.db` first if its data matters.

The `latest` tags that the stacks used before the workflow are left in place; nothing tracks them once
every environment has been deployed by the workflow.

### Deploying manually

Without the workflow, an account that can update ImageStreams in `adsp-build` can do the same steps by
hand. Tag and import the images, then apply the rest:

```sh
ENV=dev
.openshift/observability/render-stack.sh $ENV > observability.$ENV.json
jq -r '.items[] | select(.kind == "ImageStream") | "\(.metadata.name):\(.spec.tags[0].name) \(.spec.tags[0].from.name)"' \
  observability.$ENV.json | while read -r tag source; do
  oc tag -n adsp-build --source=docker "$source" "$tag" --reference-policy=local   # starts the import
done
oc get istag -n adsp-build tempo:$ENV otel-collector:$ENV prometheus:$ENV grafana:$ENV   # wait until all four resolve
# Add RoleBinding objects back if the account is a namespace admin.
jq '.items |= map(select(.kind | IN("ImageStream", "RoleBinding") | not))' observability.$ENV.json > objects.$ENV.json
oc diff -n adsp-$ENV -f objects.$ENV.json   # review before applying
oc apply -n adsp-$ENV -f objects.$ENV.json
oc rollout restart deployment/otel-collector -n adsp-$ENV   # if only its ConfigMap changed
```

`NAMESPACE` must be the namespace being applied to. It has no default, so omitting it fails instead of
scoping one environment's Grafana to another environment's namespace.

To re-import an environment's images on demand (instead of periodic polling), for example dev:

```sh
for name in tempo otel-collector prometheus grafana; do oc import-image -n adsp-build $name:dev; done
```

`oc import-image` refuses to change a tag's source; change the `*_IMAGE` parameter and deploy, or use
`oc tag --source=docker <image> <name>:<env>`.
To see the generated Grafana route host:

```sh
oc get route grafana
```

To retrieve the current Grafana admin password from the existing secret:

```sh
oc get secret grafana -o jsonpath='{.data.admin-password}' | base64 --decode && echo
```

If OAuth login redirects to `localhost`, ensure `GRAFANA_ROOT_URL` is set when
processing the template and restart Grafana.

## Endpoints

Application services should export traces to:

- OTLP gRPC: `http://otel-collector:4317`
- OTLP HTTP: `http://otel-collector:4318`

Only ADSP platform workloads in the same namespace can reach these; see [Network access](#network-access).

Grafana reaches Tempo internally at:

- `http://tempo:3200`

## Network access

Four ingress NetworkPolicies limit who can reach the collector, the two Prometheus instances and tenant
Grafana. Each selects only its own pods; nothing else in the namespace is affected, and pods in other
namespaces are refused.

| Policy | Pods | Allowed from (same namespace) | Ports |
|---|---|---|---|
| `otel-collector-ingress` | `app=otel-collector` | `component=api` or `component=job` | 4317, 4318 (OTLP) |
| | | `app=otel-collector` (metric routing, CS-6049) | 4319 |
| | | `app=prometheus` (scrape) | 8889, 8888 |
| `prometheus-ingress` | `app=prometheus` | `app=grafana`; `app=tenant-metrics-filter` (CS-6052) | 9090 |
| `prometheus-long-term-ingress` | `app=prometheus-long-term` (CS-6037) | `app=prometheus` (remote write); `app=grafana`; `app=tenant-metrics-filter` (CS-6052) | 9090 |
| `tenant-grafana-ingress` | `app=tenant-grafana` | `app=tenant-metrics-gateway` and `component=api` | 3000 |

- ADSP services, gateways and jobs already label their pods `component: api` or `component: job`, so no
  service needs a redeploy. Databases, RabbitMQ and `component: app` frontends do not, and cannot send
  telemetry (`api-docs-app` still carries `component: api`).
- Rules for CS-6037, CS-6049 and CS-6052 have no effect until those ports or pods are deployed.
- Kubelet probes, `oc port-forward`, `oc exec` and the Grafana Route are not affected.
- The deploy account's `edit` role covers NetworkPolicies, so the workflow applies them.

To allow a new workload:

- **Send telemetry:** give its pod template `component: api` or `component: job`.
- **Query a Prometheus:** add its `app` label to the `from` list of `prometheus-ingress` or
  `prometheus-long-term-ingress`, in review. For a one-off query, use
  `oc port-forward deployment/prometheus 9090` instead.

### Verifying in an environment

```sh
ns=adsp-dev
body='{"resourceMetrics":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"netpol-probe"}}]},"scopeMetrics":[{"metrics":[{"name":"netpol_probe","gauge":{"dataPoints":[{"asInt":"1"}]}}]}]}]}'
probe() {  # probe <name> [labels]
  oc run "$1" -n $ns --rm -i --restart=Never --image=registry.access.redhat.com/ubi9/ubi-minimal \
    ${2:+--labels="$2"} --command -- sh -c "
      curl -s -m 5 -o /dev/null -w 'otlp %{http_code}\n' -H 'Content-Type: application/json' \
        -d '$body' http://otel-collector:4318/v1/metrics || echo 'otlp blocked'
      curl -s -m 5 -o /dev/null -w 'prometheus %{http_code}\n' 'http://prometheus:9090/api/v1/query?query=up' \
        || echo 'prometheus blocked'"
}
probe netpol-denied                     # otlp blocked, prometheus blocked
probe netpol-allowed component=api      # otlp 200, prometheus blocked
oc exec -n $ns deploy/grafana -- curl -s -m 5 'http://prometheus:9090/api/v1/query?query=up' | head -c 80   # {"status":"success"...
```

Then check in Grafana that Tempo and Prometheus still show every service.

## Tenant Grafana

`tenant-grafana` (CS-6053) is a second Grafana, where tenant users view their tenants' usage. It is
separate from the platform Grafana: other users, its own database on `tenant-grafana-storage`, and one
data source.

`browser -> tenant-metrics-gateway (Route) -> tenant-grafana -> tenant-metrics-filter -> prometheus`

- **Sign-in.** It has no Route. The tenant metrics gateway signs users in, checks which tenants they may
  view, removes any identity headers the browser sent, and passes each request on with the auth proxy
  headers `X-WEBAUTH-USER` (the user), `X-WEBAUTH-NAME` and `X-WEBAUTH-ROLE` (`Viewer`). Grafana signs in,
  or signs up, whoever `X-WEBAUTH-USER` names. The login form, basic auth, anonymous access and login
  tokens are off, and no initial admin user is created, so there is no password to sign in with. Because
  Grafana trusts those headers, `tenant-grafana-ingress` lets only the gateway's pods reach it.
- **Users.** Everyone joins organization 1 as a Viewer, and nobody can create an organization.
- **Off:** snapshots, public dashboards and alerting (D14), Grafana's own `/metrics` endpoint (it needs no
  sign-in, and the gateway would pass it on), and calls to grafana.com and gravatar.com.
- **Data source.** One provisioned, read-only Prometheus data source, `Tenant metrics` (uid
  `tenant-metrics`), pointing at the tenant metrics filter (`TENANT_GRAFANA_DATASOURCE_URL`). Grafana sends
  the user in `X-Grafana-User`, and the filter limits every query to that user's granted tenants. If the
  filter's optional Secret `tenant-metrics-filter` has a `GRAFANA_TOKEN`, Grafana sends it in
  `X-Tenant-Metrics-Token` and the filter requires it. Both read it at startup, so restart both after
  changing it.
- **Administration.** With no admin user, changes go through the auth proxy as well: a caller that
  `tenant-grafana-ingress` lets in sends `X-WEBAUTH-ROLE: Admin` for an organization Admin. Teams and
  folders per tenant (CS-6055) are made that way. Anyone who can `oc port-forward` or `oc exec` in the
  namespace can do the same; they can already read its Secrets.
- **Dashboards.** None yet. Shared tenant dashboards come with CS-6054; the tenant usage dashboards in
  `tenant-dashboards/` are in the platform Grafana for now.
- **Environments.** Dev and uat run it. Prod has `TENANT_GRAFANA_REPLICAS=0` until the gateway is
  deployed there.

To check a running tenant Grafana from your machine (`oc port-forward` is not limited by the
NetworkPolicy; the last request signs up a user named `check:viewer`):

```sh
oc port-forward -n adsp-dev deployment/tenant-grafana 3300:3000 &
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3300/api/user                 # 401: no anonymous access
curl -s -o /dev/null -w '%{http_code}\n' -u admin:admin http://localhost:3300/api/user   # 401: no basic auth
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-WEBAUTH-USER: check:viewer' -H 'X-WEBAUTH-ROLE: Viewer' \
  -H 'Content-Type: application/json' -d '{"name":"x","type":"prometheus","access":"proxy","url":"http://x"}' \
  http://localhost:3300/api/datasources                                                 # 403: a Viewer cannot add one
```

## Cluster metrics

The `Cluster Prometheus` datasource (uid `cluster-prometheus`) reads pod, container and deployment
metrics from OpenShift cluster monitoring: kube-state-metrics (`kube_pod_*`, `kube_deployment_*`,
`kube_resourcequota`) and cAdvisor (`container_cpu_*`, `container_memory_*`, `container_network_*`).
The SDK metrics are not there; they stay in the `Prometheus` datasource.

It queries `https://thanos-querier.openshift-monitoring.svc:9092`, the tenancy port. Port 9091 needs
cluster-wide `cluster-monitoring-view`, which an environment's Grafana should not have. Port 9092
requires a `namespace` query parameter, checks that the token can view that namespace, and injects
`namespace="<NAMESPACE>"` into every selector. So:

- Queries need no namespace selector, and cannot read another namespace. Asking for one returns 403.
- The datasource must use `GET`. Access is checked with the verb mapped from the HTTP method, and the
  `create` that `POST` maps to is not in `view`.
- `/api/v1/query`, `/query_range`, `/labels`, `/label/<name>/values` and `/series` work, so template
  variables (`label_values(...)`) do. `/api/v1/metadata` returns 404, so the query editor shows no
  metric help text.

The template creates what the datasource authenticates with:

| Object | Purpose |
|---|---|
| ServiceAccount `${GRAFANA_NAME}-metrics` | Identity for the queries. Not the Grafana pod's own account, so the pod gains no API access. |
| RoleBinding `${GRAFANA_NAME}-metrics-view` | ClusterRole `view` in `NAMESPACE` only. |
| Secret `${GRAFANA_NAME}-metrics-token` | Long-lived `kubernetes.io/service-account-token`; the token controller fills in `token`. |
| ConfigMap `${GRAFANA_NAME}-service-ca` | Annotated `service.beta.openshift.io/inject-cabundle`, so it receives the service CA that signs thanos-querier's certificate. TLS is verified, not skipped. |

The account, binding and token Secret are created in `NAMESPACE` explicitly, so the binding always
grants to an account in its own namespace. The token and CA reach Grafana as the
`CLUSTER_METRICS_TOKEN` and `CLUSTER_METRICS_CA_CERT` environment variables, which the datasource file
interpolates. Grafana reads them only at startup: after the token Secret is recreated or the service
CA rotates, restart it with `oc rollout restart deployment/grafana`.

To check the datasource, open it under Connections > Data sources and choose Test, or run a query in
Explore such as `sum(kube_pod_status_phase{phase="Running"})`. The `adsp-workload-health` dashboard
(see [Dashboards](#dashboards)) is built on it.

## Evaluation Notes

- The stack is designed to run as a platform-owned service.
- Tempo uses a persistent volume in this configuration so traces survive pod restarts.
- For larger-scale production, the next step would typically be distributed Tempo with object storage.
- Suggested evaluation path: deploy the stack in one environment, point one or two services at the collector, validate HTTP and RabbitMQ trace flows, then standardize SDK configuration for all teams.

## Metrics from the SDK

Every service built on `@abgov/adsp-service-sdk` emits the series below when `initializePlatform` is
given a metrics endpoint. Names are the Prometheus form after OTLP translation: dots become
underscores, counters gain `_total`, and a millisecond histogram gains `_milliseconds` plus the usual
`_bucket`/`_count`/`_sum`. Labels are likewise underscored, so `adsp.tenant` is queried as
`adsp_tenant`.

| Metric | Labels | Answers |
|---|---|---|
| `http_server_request_count_total` | `http_request_method`, `http_route`, `http_response_status_code`, `adsp_tenant`, `adsp_tenant_id` | Request rate, by route and status. |
| `http_server_request_duration_milliseconds` | as above | Latency per route. |
| `http_server_request_errors_total` | as above | 5xx rate. 4xx is not an error here; the caller owns those. |
| `http_server_request_active` | `http_request_method` | In-flight requests. Method only -- the route is not known when a request starts, and the increment and decrement have to carry identical labels. |
| `adsp_benchmark_duration_milliseconds` | `benchmark_name`, `http_request_method`, `http_route`, `adsp_tenant`, `adsp_tenant_id` | Where time goes inside a request: operation handling, tenant and configuration retrieval, validation. |
| `adsp_cache_lookups_total` | `adsp_cache_name`, `adsp_cache_result` | Whether the SDK's caches are working. `adsp_cache_name` is one of `configuration`, `directory`, `tenant`, `issuer`, `jwks-client`, plus any a service registers itself. |
| `adsp_job_duration_milliseconds` | `adsp_job_name`, `adsp_job_result` | Scheduled job runtime, run rate (`_count`) and failure rate (`adsp_job_result="error"`). |
| `platform_healthcheck_duration_milliseconds` | `cache_hit` | Cost of the health endpoint, split by whether it answered from its 120s cache. |
| `platform_healthcheck_dependency_status` | `dependency` | Per-dependency health, 1 healthy and 0 unhealthy. |
| `platform_healthcheck_dependency_failures_total` | `dependency` | Count of failed dependency checks. |

Label sets are deliberately small and fixed. Route labels come from the Express route template, never
the request path, and tenants appear as an `adsp_tenant` label combining name and id rather than
as a raw URN -- a URN contains regex metacharacters that Grafana's `:regex` formatter escapes into
PromQL that will not parse. `adsp_tenant_id` carries the same bare id on its own, for the tenant
metrics filter; it is one-to-one with `adsp_tenant`, so it adds no series.

### Replicas and collector replicas

Every series also carries the resource labels, among them `service_name` and `service_instance_id`.
The SDK sets `service.instance.id` to `OTEL_SERVICE_INSTANCE_ID`, or else the host name, which is the
pod name. The collector's Prometheus exporter also copies it into `instance`, which Prometheus stores
as `exported_instance` because `instance` is the scrape target. Without a per-replica id, replicas of
a service produced identical label sets and the exporter kept only the last writer, so counters read
low and `increase()` mistook the drops for resets.

Each pod's metric series is exposed by one collector replica. OTLP ingest goes through the
load-balanced service, so an export can land on any replica. That replica's `load_balancing/metrics`
exporter forwards it, by a hash of its resource attributes (which include `service.instance.id`), to
the owning replica's `otlp/routed` receiver on port `4319`. Replicas are found through the headless
`otel-collector-metrics` service, which lists only ready pods. Only the owning replica runs the metrics
processors and the Prometheus exporter for that pod.

Before this routing, successive exports from one pod landed on different collectors and each kept the
last value it received; measured in dev on 2026-12-04, 155 of 195 `http_server_request_count_total`
series were on both collector targets, 110 of them with different values, and totals had to take
`max without (instance)` first. Totals for reports now sum the pods directly:

```promql
sum without (instance, service_instance_id, exported_instance) (
  http_server_request_count_total{service_name="form-service"}
)
```

To check that no pod is exposed twice, this returns no series:

```promql
count without (instance) (http_server_request_count_total) > 1
```

When the set of ready collector replicas changes (rollout, scale or restart), about 1/N of the pods
move to another replica. The replica that lost a pod keeps exposing its last value until the
Prometheus exporter expires it (`metric_expiration`, 5 minutes by default), so for up to 5 minutes the
check above can return series and summed totals read high. `max without (instance)` stays correct
during that window.

Span metrics and service graph metrics are not routed. Each replica derives them from the spans it
received, so they are partial counts per replica and summing across replicas is already correct.

Dashboard panels aggregate with `sum by (...)` or `histogram_quantile(... sum by (le) ...)`, which
drops the per-pod labels, so this change does not alter them.

Per-pod series raise the series count by at most the replica count. In dev on 2026-12-04 the SDK and
span metrics were 12,131 distinct series across 3-replica services; the upper bound with per-pod
series is about 35,000, below the scrape's `sample_limit` of 150,000 per collector target. The two
added labels take the largest series (span metrics, 16 labels with `__name__`) to 18, under `label_limit` 40.

Hit ratio per cache:

```promql
sum by (adsp_cache_name) (rate(adsp_cache_lookups_total{adsp_cache_result="hit"}[5m]))
  / sum by (adsp_cache_name) (rate(adsp_cache_lookups_total[5m]))
```

Jobs that failed in the last day:

```promql
sum by (service_name, adsp_job_name) (increase(adsp_job_duration_milliseconds_count{adsp_job_result="error"}[1d])) > 0
```

Beware `rate()` and `increase()` across a deploy: a restart resets the counters and these functions
extrapolate the gap, which has produced findings off by two orders of magnitude here more than once.
Confirm anything surprising against the raw counter delta before believing it.

`adsp_job_duration_milliseconds` is covered by `adsp-service-telemetry.json`; no dashboard covers
`adsp_cache_lookups_total` yet.

## Dashboards

`dashboards/` and `tenant-dashboards/` hold the Grafana dashboards as JSON, and they are provisioned
rather than imported by hand. `observability-stack.yml` mounts three ConfigMaps into Grafana:

- `grafana-dashboard-provider` -- the provisioning provider config, inline in `observability-stack.yml`, mounted at
  `/etc/grafana/provisioning/dashboards`. Provider `adsp` loads `/etc/grafana/dashboards` into the
  General folder, and provider `adsp-tenant-usage` loads `/etc/grafana/tenant-dashboards` into the
  `Tenant Usage` folder (uid `tenant-usage`).
- `grafana-dashboards` -- the dashboard JSON itself, mounted at `/etc/grafana/dashboards`. This one is
  built from the files in this directory rather than inlined, because ~100KB of JSON in the template
  would make it unreadable. The volume is marked optional, so Grafana starts even before it exists.
- `grafana-tenant-dashboards` -- the same for `tenant-dashboards/`, mounted at `/etc/grafana/tenant-dashboards`.

`.github/workflows/observability.yml` validates both directories on pull requests, fails if a dashboard
uid appears in both, and deploys merged changes to `adsp-dev` automatically, to `adsp-uat` after
`Staging-gate` approval, and to `adsp-prod` on a manual workflow run. To validate locally or apply to a
namespace by hand:

```sh
tools/observability/apply-dashboards.sh --validate
tools/observability/apply-dashboards.sh --validate .openshift/observability/tenant-dashboards
tools/observability/apply-dashboards.sh adsp-dev
tools/observability/apply-dashboards.sh adsp-dev grafana-tenant-dashboards .openshift/observability/tenant-dashboards
```

The script validates each file against the conventions below and fails rather than shipping something
Grafana would reject. It replaces the ConfigMap in place without a `last-applied-configuration`
annotation, so it is idempotent and removed files are pruned cleanly.

UI edits are permitted (`allowUiUpdates: true`) so panels can be iterated on, but the ConfigMap is
reloaded on pod restart and every 60s, so anything not exported back into this directory is eventually
overwritten. Export and commit when you are happy with a change.

| File | Answers |
|---|---|
| `adsp-service-overview.json` | Is a service healthy, and which routes are slow or failing? |
| `configuration-service-performance.json` | The same, narrowed to configuration-service, plus its internal benchmark phases. |
| `adsp-service-dependencies.json` | What is a service waiting on? Outbound latency per callee, service graph edges, event bus depth. |
| `adsp-service-telemetry.json` | What are a service's HTTP traffic, databases, message consumers and background jobs doing, and what span volume does it emit? HTTP by tenant, MongoDB, PostgreSQL, Redis, RabbitMQ handler/publish spans, SDK job runs and Tempo drill-down. |
| `adsp-event-bus-rabbitmq.json` | Is the event bus about to block, and are domain events flowing without loss? Broker-side view. |
| `adsp-workload-health.json` | Are pods running, restarting or short of replicas, and what CPU, memory and network do they use? From `Cluster Prometheus`, so it covers every workload in the namespace, not only SDK services. |

`adsp-event-bus-rabbitmq.json` covers only per-node aggregates, because
`prometheus.return_per_object_metrics` is deliberately off -- per-object series scale with
queues x channels x connections. It can show that the bus is backing up but not which queue is
responsible; use the management UI on the affected node for that.

`adsp-workload-health.json` works in any environment unchanged, because the datasource supplies
the namespace. Its Namespace CPU % is usage against the ResourceQuota `limits.cpu`, and reads No data
in a namespace without one. The replicas table lists Deployments only; DeploymentConfigs and
StatefulSets are not in it. The Network panel draws receive above the axis and transmit below it,
per workload: pods are mapped to their Deployment through `kube_pod_owner` and
`kube_replicaset_owner`, to their DeploymentConfig through `kube_replicationcontroller_owner`, and
otherwise to their direct owner (a StatefulSet, for example), so no pod is dropped. The Deployment
filter lists Deployments only, so DeploymentConfigs and StatefulSets appear in the panel only under
All.

### Conventions

Keep these so the files stay diffable:

- **Filename is the dashboard `uid`**, kebab-case. The uid is the stable identifier Grafana uses in
  links and provisioning; the title is not. Grafana's own export adds a timestamp suffix and spaces,
  so rename before committing.
- **`id` must be `null`.** Grafana's export writes its own instance-local numeric id, which collides
  when the file is imported into a different Grafana. `null` means "create new".
- **No `version` key.** Grafana increments it on every save, so leaving it in makes every re-export
  a diff even when nothing changed.

After exporting from the UI, normalise before committing with
`tools/observability/normalize-dashboard.mjs <exported-file>`.

### Template variables

Interpolate with `${var:pipe}`, never `${var:regex}`. The regex formatter backslash-escapes regex
metacharacters and PromQL rejects escapes such as `\(` and `\.`, so a label value containing a dot
or a bracket makes the panel fail to parse rather than return no data. Set `allValue` to `.*` on
multi-select variables so "All" also matches series where the label is absent.

### Tenant usage dashboards

`tenant-dashboards/` holds one dashboard per service with tenant usage metrics, in the `Tenant Usage`
folder. They are built on the business counters each service records (see the metrics section of each
service's page in `docs/services/`), not on the SDK HTTP metrics.

| File | Answers |
|---|---|
| `adsp-form-service-tenant-usage.json` | How many forms does a tenant create, submit and delete, and how many drafts are open or inactive for 90 days? |
| `adsp-file-service-tenant-usage.json` | How many files and bytes does a tenant upload, download and delete, how many uploads fail, and how much is stored? |
| `adsp-event-service-tenant-usage.json` | How many events does a tenant send, by class and type, and how many submissions fail? |
| `adsp-notification-service-tenant-usage.json` | How many notifications does a tenant request and send, by channel and type, how many sends fail, and how long does sending take? |
| `adsp-pdf-service-tenant-usage.json` | How many PDFs does a tenant generate, by template, how many fail, and how long does generation take? |

Every dashboard has the same rows: **Summary** (stat panels for the selected time range), **Trends**
(one time series per metric, per interval of at least 1 hour), **Breakdown** (top 10 by type or
template), **Tenants** (a table of the summary values per tenant) and a collapsed **About these
metrics** with the metric definitions.

They are written so the same file works in platform Grafana and in tenant Grafana:

- Every panel and query variable selects Prometheus through the `datasource` variable (`${datasource}`).
  Its regex hides `Cluster Prometheus`, which has no service metrics. In tenant Grafana, select the
  tenant-filtered data source.
- The `tenant` variable lists `adsp_tenant_id` values from the data and has no `allValue`, so All
  expands to the listed ids rather than `.*`.
- Queries filter on `service_name`, because `adsp-otel-demo` writes metrics with the same names in dev.

Counts are exact counter deltas rather than `increase()`:

```promql
sum(
  ((max without (instance) (last_over_time(<selector>[$__range]))
    - (max without (instance) (last_over_time(<selector>[5m] offset $__range))
       or max without (instance) (last_over_time(<selector>[$__range])) * 0)) >= 0)
  or max without (instance) (last_over_time(<selector>[$__range]))
)
```

For each pod series, this is the last value in the range minus the value just before it, taking 0 for
a series that first appears in the range and the last value for a counter that reset. `max without
(instance)` makes a pod one series whichever collector replica exposes it. Each pod is exposed by one
replica (see [Replicas and collector replicas](#replicas-and-collector-replicas)), but when the ready
replicas change, a pod moves to another replica and its counter continues under a new `instance`.
Without the `max`, that series would first appear in the range and its whole cumulative value would be
counted; measured in dev on 2026-12-10, after a collector rollout, file uploads over the previous 20
hours read 6 without it and 0 with it. Before the routing was deployed to dev (2026-12-09 12:48 MST),
the same pod was also exposed by both replicas at once.

`increase()` is wrong for low-volume business counters: a series appears with its first event already
counted, so a tenant's single submission reads 0. Measured in dev on 2026-12-10 over 7 days, it gave 0
for the CS-6032 test forms where the raw samples had 2. The exact delta matched the raw samples in every
case checked, and the CS-6032 verification counts in dev and uat.

Gauges that every replica reports from a shared database count (`adsp_form_drafts_outstanding`,
`adsp_file_stored_files`, `adsp_file_stored_bytes`) take `max` across replicas, never `sum`.

Prometheus keeps 7 days. For a longer range the value before the range is no longer stored, so a count
falls back to each pod's whole counter value in the range and is not reliable.
