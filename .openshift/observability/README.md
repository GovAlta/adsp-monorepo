# Observability

This folder contains a Tempo-based tracing stack intended to be run as a
platform capability on OpenShift. Application teams should emit OTLP traces to
the shared collector endpoint and should not deploy their own tracing stack.

Files in this folder:

- `observability-stack.yml`: one-template deployment of Tempo + Collector + Prometheus + Thanos + Grafana.
- `render-stack.sh`: renders the template for dev, uat or prod with the parameters it is deployed with.
- `dashboards/`: Grafana dashboards provisioned through the `grafana-dashboards` ConfigMap.
- `tenant-dashboards/`: tenant usage dashboards provisioned through the `grafana-tenant-dashboards` ConfigMap
  into the platform Grafana's `Tenant Usage` folder and, read-only, into tenant Grafana's `ADSP Templates`
  folder; see [Tenant usage dashboards](#tenant-usage-dashboards).
- `../../tools/observability/thanos-blob.cjs`: creates the Thanos Blob Storage container and its SAS; see
  [Long-term metrics](#long-term-metrics).

## Topology

Recommended topology per environment:

`services -> otel-collector -> tempo -> grafana`

`services -> otel-collector -> prometheus (+ thanos sidecar -> Azure Blob Storage) -> thanos-query -> grafana`

Run one stack per environment, owned by the platform team.

## Components

`observability-stack.yml` deploys all of these together:

- Tempo with persistent local storage and OTLP ingest (`4317`/`4318`)
- OpenTelemetry Collector with retry queue, batching, environment tagging, and per-pod routing of
  metrics across replicas (see [Replicas and collector replicas](#replicas-and-collector-replicas))
- Prometheus, keeping 7 days locally, with a Thanos sidecar that uploads its blocks to Azure Blob Storage
- Thanos store gateway, compactor and querier, which keep and serve the longer history; see
  [Long-term metrics](#long-term-metrics)
- Grafana with a pre-provisioned Tempo datasource and route, and a Prometheus datasource that queries the
  Thanos querier
- A Cluster Prometheus datasource for OpenShift cluster monitoring, scoped to the namespace; see
  [Cluster metrics](#cluster-metrics)
- NetworkPolicies that limit who can reach the collector, Prometheus, Thanos and tenant Grafana; see
  [Network access](#network-access)
- Tenant Grafana, a second Grafana for tenant users, reached only through the tenant metrics gateway; see
  [Tenant Grafana](#tenant-grafana)

Application services should target the collector service, not Tempo directly.

## Deploy

`.github/workflows/observability.yml` deploys the stack and the provisioned dashboards, the same way
`.github/workflows/monitoring.yml` applies alerting:

| Trigger | Deploys |
|---|---|
| Pull request changing the template, `render-stack.sh`, `dashboards/`, `tenant-dashboards/`, `apply-dashboards.sh`, `tenant-usage-rollups.*`, an `observability-stack.env` or the workflow | Nothing. Renders the stack for dev, uat and prod, tests the [tenant usage rollups](#tenant-usage-rollups) with `promtool`, and validates `dashboards/` and `tenant-dashboards/`. |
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

1. If the stack changed (or `component` is `all`/`stack`), checks the `THANOS_BLOB_CONNECTION_STRING`
   environment secret: it must be `BlobEndpoint=https://<account>.blob.core.windows.net/;SharedAccessSignature=<SAS>`
   with a container SAS (`sr=c`) tied to a stored access policy (`si=`). An account key or account SAS is refused.
2. If dashboards changed (or `component` is `all`/`dashboards`), resolves the names of the `dashboards` and
   `tenant-dashboards` ConfigMaps from `render-stack.sh <env>` and server dry-runs both with
   `tools/observability/apply-dashboards.sh --dry-run`.
3. If the stack changed (or `component` is `all`/`stack`), renders the template with `render-stack.sh <env>`
   and dry-runs it against `adsp-<env>`.
4. Points the environment's ImageStream tags in `adsp-build` at the source images (`oc tag`), which starts
   their import, and waits for it, failing if an import does not succeed.
5. If dashboards changed (or `component` is `all`/`dashboards`), applies both dashboard ConfigMaps with
   `tools/observability/apply-dashboards.sh`; see [Dashboards](#dashboards). This runs before the stack is
   applied because Grafana reads its optional dashboard volumes when its pod starts: a ConfigMap created
   after Grafana rolls stays empty in the new pod until Grafana restarts again.
6. Writes Secret `thanos-objstore` (keys `storage-account` and `connection-string`) from the environment
   secret with a server-side apply, so the SAS is not copied into a `last-applied-configuration` annotation.
7. Applies everything except the ImageStreams and RoleBindings to `adsp-<env>`, with each container's
   image set to the imported digest so each Deployment rolls once, and deletes the retired
   `prometheus-long-term-ingress` NetworkPolicy if it is still there.
8. Restarts a Deployment whose ConfigMap or Secret changed but whose pods were not replaced by the apply. The
   components, the collector and Thanos included, read their config only at startup.
9. Waits for the Deployments to roll out and checks that every container runs the imported image.

It does not back up Grafana's database or tenant Grafana's.

The deploy account has `edit` in `adsp-<env>`, which cannot read or write RoleBindings. The job skips
`grafana-metrics-view` (see [Cluster metrics](#cluster-metrics)) and, where log access is approved,
`grafana-logs-view` (see [Platform trace links](#platform-trace-links)). A namespace admin applies
the rendered bindings when they are new or change:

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
| `GRAFANA_LOKI_SERVICE` | `logging-loki-gateway-http` | unset | unset |
| `TENANT_GRAFANA_ROOT_URL` | `https://tenant-metrics-gateway-adsp-dev.apps.aro-01.int.gov.ab.ca` | `https://tenant-metrics-gateway-adsp-uat.apps.aro-01.int.gov.ab.ca` | `https://tenant-metrics-gateway-adsp-prod.apps.aro-01.int.gov.ab.ca` |
| `TENANT_GRAFANA_REPLICAS` | `1` | `1` | `0` |
| CPU requests and limits | reduced | reduced | template defaults |
| `THANOS_RETENTION_RAW`, `_5M`, `_1H` | `30d`, `30d`, `90d` | `30d`, `30d`, `90d` | template defaults `30d`, `90d`, `395d` |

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
| Tempo | `ghcr.io/govalta/mirror/tempo:2.10.11` (mirror of `docker.io/grafana/tempo:2.10.11`) |
| OpenTelemetry Collector | `ghcr.io/open-telemetry/opentelemetry-collector-releases/opentelemetry-collector-contrib:0.166.0` |
| Prometheus | `quay.io/prometheus/prometheus:v3.16.0` |
| Thanos (sidecar, store gateway, compactor, querier) | `quay.io/thanos/thanos:v0.42.5` |
| Grafana | `ghcr.io/govalta/mirror/grafana:12.4.16` (mirror of `docker.io/grafana/grafana:12.4.16`); tenant Grafana runs the same image |

Grafana Labs publishes Tempo and Grafana images only on Docker Hub, so they are copied to
`ghcr.io/govalta/mirror` with their digests unchanged and imported from there. Thanos, like Prometheus, is
published on quay.io and imported from there directly. To change the version of a mirrored image,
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
oc get istag -n adsp-build tempo:$ENV otel-collector:$ENV prometheus:$ENV thanos:$ENV grafana:$ENV   # wait until all five resolve
# Create Secret thanos-objstore first; see "Long-term metrics".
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
for name in tempo otel-collector prometheus thanos grafana; do oc import-image -n adsp-build $name:dev; done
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

Six ingress NetworkPolicies limit who can reach the collector, Prometheus, the Thanos components and tenant
Grafana. Each selects only its own pods; nothing else in the namespace is affected, and pods in other
namespaces are refused.

| Policy | Pods | Allowed from (same namespace) | Ports |
|---|---|---|---|
| `otel-collector-ingress` | `app=otel-collector` | `component=api` or `component=job` | 4317, 4318 (OTLP) |
| | | `app=otel-collector` (metric routing, CS-6049) | 4319 |
| | | `app=prometheus` (scrape) | 8889, 8888 |
| `prometheus-ingress` | `app=prometheus` | `app=tenant-metrics-filter` (query parsing, CS-6052) | 9090 |
| | | `app=thanos-query` (Thanos sidecar Store API) | 10901 |
| `thanos-query-ingress` | `app=thanos-query` | `app=grafana`; `app=tenant-metrics-filter` (CS-6052); `app=prometheus` (scrape) | 10902 |
| `thanos-store-ingress` | `app=thanos-store` | `app=thanos-query` (Store API) | 10901 |
| | | `app=prometheus` (scrape) | 10902 |
| `thanos-compact-ingress` | `app=thanos-compact` | `app=prometheus` (scrape) | 10902 |
| `tenant-grafana-ingress` | `app=tenant-grafana` | `app=tenant-metrics-gateway` and `component=api` | 3000 |

- ADSP services, gateways and jobs already label their pods `component: api` or `component: job`, so no
  service needs a redeploy. Databases, RabbitMQ and `component: app` frontends do not, and cannot send
  telemetry (`api-docs-app` still carries `component: api`).
- Grafana and the tenant metrics filter read metrics through the Thanos querier, not Prometheus. The filter
  still calls Prometheus on 9090, only to parse queries.
- `prometheus-long-term-ingress`, for a second Prometheus that CS-6037 replaced with Thanos, is no longer in
  the template; the workflow deletes it.
- Kubelet probes, `oc port-forward`, `oc exec` and the Grafana Route are not affected.
- The deploy account's `edit` role covers NetworkPolicies, so the workflow applies them.

To allow a new workload:

- **Send telemetry:** give its pod template `component: api` or `component: job`.
- **Query metrics:** add its `app` label to the `from` list of `thanos-query-ingress`, in review. For a
  one-off query, use `oc port-forward deployment/thanos-query 10902` instead.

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
        || echo 'prometheus blocked'
      curl -s -m 5 -o /dev/null -w 'thanos-query %{http_code}\n' 'http://thanos-query:10902/api/v1/query?query=up' \
        || echo 'thanos-query blocked'"
}
probe netpol-denied                     # otlp blocked, prometheus blocked, thanos-query blocked
probe netpol-allowed component=api      # otlp 200, prometheus blocked, thanos-query blocked
oc exec -n $ns deploy/grafana -- curl -s -m 5 'http://thanos-query:10902/api/v1/query?query=up' | head -c 80   # {"status":"success"...
```

Then check in Grafana that Tempo and Prometheus still show every service.

## Tenant Grafana

`tenant-grafana` (CS-6053) is a second Grafana, where tenant users view their tenants' usage. It is
separate from the platform Grafana: other users, its own database on `tenant-grafana-storage`, and one
data source.

`browser -> tenant-metrics-gateway (Route) -> tenant-grafana -> tenant-metrics-filter -> thanos-query`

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
  `tenant-grafana-ingress` lets in sends `X-WEBAUTH-ROLE: Admin` for an organization Admin. The tenant
  metrics gateway administers each tenant's team and folder that way (CS-6055; see the gateway's
  service page). Anyone who can `oc port-forward` or `oc exec` in the namespace can do the same; they can
  already read its Secrets.
- **Dashboards.** The tenant usage dashboards from `tenant-dashboards/` are the shared templates, read-only
  in the `ADSP Templates` folder (CS-6054); see [Dashboards](#dashboards). The gateway's `/gateway/open`
  lands on the Tenant Usage Overview with the tenant selected. A tenant's users save their own copies
  in the tenant's folder, `tenant-<tenant ID>`, which only the tenant's team can see (CS-6055).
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

## Platform trace links

Use a platform Grafana account with Explore access. Open a recent Tempo trace and select the
link icon on a service span. These links do not change the permissions of the Viewer role.
The metric links use `prometheus` (Thanos), not `cluster-prometheus`. They map `service.name` to
`service_name` and show service aggregates from five minutes before the span to five minutes after it.
For a quiet service, the five-minute request rate can be zero and p95 undefined even when an initial
request was recorded. **Cumulative HTTP requests by status** shows the current counters without
requiring a second sample. It deduplicates collector replicas and sums across pods. Counters can reset
when pods restart or disappear; this is not a count of requests within the selected window.

**OpenShift logs for this trace** opens the console's application logs for the namespace, trace ID
and Explore time range. The console checks the viewer's own OpenShift permissions. This is the only
log link when `GRAFANA_LOKI_SERVICE` is unset.

**Dev log access covers all signed-in platform Grafana users, including Viewers.** Grafana OSS
does not restrict access per datasource. Explore is needed for the walkthrough, not for log access:
Viewers can query Application Logs through `/api/ds/query` with the same namespace-scoped reader.
Only dev is enabled. Do not enable it elsewhere without approval for that environment's full audience.

1. Confirm the `logging-view-plugin` ConsolePlugin's backend service and its service CA for
   `https://<service>.openshift-logging.svc:8080/api/logs/v1/application`.
2. Set `GRAFANA_LOKI_SERVICE=<service>` in that environment's `observability-stack.env`. Always
   use `render-stack.sh`: it omits the reader, binding, token and Loki datasource when unset.
3. Have a namespace admin apply the rendered `grafana-logs-view` RoleBinding before rollout. It grants
   `cluster-logging-application-view` to `grafana-logs` in that namespace only. The stack provisions
   that ServiceAccount and the `grafana-logs-token` Secret, populated by the token controller.
   Neither the Grafana pod identity nor the cluster metrics reader is granted log access.
4. Restart Grafana after token rotation. To disable, revoke `grafana-logs-view`, remove the parameter
   and redeploy, then remove the unused token Secret and ServiceAccount. Applying the reduced stack
   alone does not delete those OpenShift objects.

With the SDK structured logging change deployed, use **Related logs** on a request that
calls another service. The query searches the namespace for the trace ID within one minute either
side of the span, then displays the OpenShift collector's `message` as the original application
JSON or plain text. Unwrapped lines are shown as received. This changes only the Grafana display,
not the stored logs or the OpenShift console link. Check that the returned logs have the same
`trace_id` across services. No trace ID is indexed as a Loki label.

**Latency to trace:** send several requests to an SDK service with tracing and metrics enabled.
Allow for the SDK export interval (60s by default) and a collector scrape (30s). In **ADSP Service
Overview > Top Routes by P95 Latency** or **Configuration Service Performance > P95 Latency by Method**,
choose a recent time range, click a diamond marker and select **Query with Tempo**. The trace ID
in Tempo should match the marker's `trace_id`.
The marker is an individual request, not the calculated p95. The panels use raw histogram buckets;
recording rules do not carry exemplars. The collector exposes them via OpenMetrics and Prometheus
stores them in a bounded buffer accessible through Thanos Query, not in historical Thanos blocks.
For a missing marker check `/api/v1/query_exemplars` on Thanos Query with the raw bucket selector
and the same time range. A retained exemplar cannot open a trace that was dropped or has expired.
These links and data sources do not change tenant Grafana.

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

## Long-term metrics

Prometheus keeps 7 days on its 10Gi PVC. Thanos keeps the longer history in Azure Blob Storage (CS-6037):

| Component | Deployment | What it does |
|---|---|---|
| Sidecar | container `thanos-sidecar` in `prometheus` | Uploads each 2h TSDB block to the container, and serves the local 7 days to the querier (gRPC 10901). |
| Store gateway | `thanos-store` | Serves the blocks in object storage. Its `emptyDir` holds only index-header caches. |
| Compactor | `thanos-compact` | Compacts 2h blocks into 8h, 2d and 14d blocks, down-samples to 5m (blocks of 40h or more) and 1h (blocks of 10d or more), and deletes blocks past each resolution's retention, 48h after marking them. |
| Querier | `thanos-query` | Prometheus HTTP API on 10902 over the sidecar and the store gateway. Grafana's `Prometheus` datasource (uid `prometheus`) and the tenant metrics filter's `prom-label-proxy` query it. |

- `--storage.tsdb.min-block-duration` and `--storage.tsdb.max-block-duration` are both `2h`, which turns off
  Prometheus' own compaction so the sidecar uploads every block exactly once. `PROMETHEUS_RETENTION` stays
  `7d` and the PVC stays 10Gi. Blocks are no longer merged locally, so 7 days take about 84 blocks; check that
  `prometheus_tsdb_storage_blocks_bytes` stays well below the PVC (uat had 2.5 GB in compacted blocks
  on 2026-12-11).
- Prometheus has the external label `prometheus_replica="<namespace>/prometheus"`, which Thanos requires
  to identify the blocks. The querier treats it as a replica label (`--query.replica-label`) and drops it
  from results, so dashboards see the same labels as before and the 7 days the sidecar and the store gateway
  both serve are merged.
- Run exactly one compactor. Two would compact the same blocks.
- The compactor's work directory is an `emptyDir` limited to `THANOS_COMPACT_WORK_DIR_SIZE` (20Gi), not a PVC:
  the `azure-disk` quota of each namespace (75Gi) had 3Gi free in dev and prod and 8Gi in uat, and a
  compaction of 14 days of raw data needs about twice that block's size (about 4 GB in dev and 10 GB in uat).
  Thanos keeps all state in object storage, so after a restart the compactor downloads what it needs again.
  The namespaces have no ephemeral storage quota.
- Blocks that Prometheus compacted before the sidecar was added are not uploaded; they expire locally within
  7 days. History in object storage starts when the sidecar is deployed.

### Object storage

Each environment reuses the storage account file service already uses (`BLOB_ACCOUNT_URL` in the
`file-service` ConfigMap: `goaccadspdev`, `goaccadspuat` and `goaccadspprod`) with a separate private
container, `thanos-metrics` (`THANOS_CONTAINER`). The dev and uat accounts resolve to private endpoints;
prod's to the public endpoint. All three were reachable on 443 from `adsp-<env>` on 2026-12-11.

- Thanos never gets the account key, which can read every tenant's files. It uses a SAS that is scoped to the
  `thanos-metrics` container (`sr=c`), allows read, write, delete and list, and is tied to a stored access policy,
  so it can be extended or revoked without a new token. The workflow refuses anything else.
- The SAS reaches the pods as Secret `thanos-objstore`, written by the workflow from the GitHub environment
  secret `THANOS_BLOB_CONNECTION_STRING` (`BlobEndpoint=https://<account>.blob.core.windows.net/;SharedAccessSignature=<SAS>`).
  The file service Secret is not mounted. ConfigMap `thanos` holds the rest of the objstore configuration and
  references the Secret's values as `$(THANOS_STORAGE_ACCOUNT)` and `$(THANOS_CONNECTION_STRING)`, which Thanos
  substitutes from the container environment. `storage_create_container` is `false`, because the SAS cannot
  create containers.
- Account settings such as blob soft delete and versioning also apply to file service files and are not
  changed, and the container has no lifecycle policy: the compactor deletes expired blocks.
- Security has to be told that metrics share the storage accounts with tenant files.

`tools/observability/thanos-blob.cjs` creates the container, the stored access policy and the SAS. It runs in
the `file-service` pod, which has the account key, so the key never leaves the cluster:

```sh
ENV=dev
GH_ENV=Dev   # Dev, Staging or Production
script=tools/observability/thanos-blob.cjs
oc exec -i -n adsp-$ENV deploy/file-service -- node - check < $script   # soft delete, versioning, policies
oc exec -i -n adsp-$ENV deploy/file-service -- node - create thanos-metrics-2026 365 < $script \
  | gh secret set THANOS_BLOB_CONNECTION_STRING --env $GH_ENV --repo GovAlta/adsp-monorepo
```

`create` creates the container if it is missing (private), adds or replaces the stored access policy
(`rwdl`, expiring after the given days), and prints the connection string only after a probe blob was
written, read, listed and deleted with the SAS, and the SAS was refused for another container. Then deploy
the stack (Actions > Observability stack > Run workflow, component `stack`, or a push to `main`).

### Rotating or revoking the SAS

- **Extend:** rerun `create` with the same policy id and a new number of days. The SAS does not change.
- **Rotate:** run `create` with a new policy id (for example `thanos-metrics-2027`) piped to `gh secret set`,
  run the workflow for the environment (component `stack`), which updates Secret `thanos-objstore` and restarts
  the Thanos pods, then revoke the old policy:
  `oc exec -i -n adsp-$ENV deploy/file-service -- node - revoke thanos-metrics-2026 < $script`.
  A container holds at most 5 stored access policies.
- **Revoke at once:** `revoke` the policy. Every SAS issued under it stops working within 30 seconds, and
  uploads, queries of history and compaction fail until a new SAS is deployed. Prometheus keeps its 7 days and
  the sidecar uploads the missed blocks once it has a working SAS, as long as they have not expired locally.

### Retention

Retention is set per resolution on the compactor, from the block's end time, so data is kept for at least
the listed time and at most until the whole block (up to 14 days) has expired:

| Resolution | dev | uat | prod |
|---|---|---|---|
| Raw | 30 days | 30 days | 30 days |
| 5m | 30 days | 30 days | 90 days |
| 1h | 90 days | 90 days | 395 days (13 months) |
| Prometheus local | 7 days | 7 days | 7 days |

Every resolution is kept for more than 10 days, so blocks are down-sampled before they expire. Change them
with `THANOS_RETENTION_RAW`, `THANOS_RETENTION_5M` and `THANOS_RETENTION_1H` in the environment's
`observability-stack.env`.

### Reading history

The querier reads raw data unless a query asks otherwise; it does not choose a resolution by step
(`--query.auto-downsampling` is off). That keeps Grafana's results unchanged: on 5m and 1h data,
`last_over_time` returns a window average rather than the last sample, so the exact counter deltas of the
tenant usage dashboards would be wrong on down-sampled data. Dashboards therefore see 30 days of raw data.

To read older, down-sampled data, add `max_source_resolution` (`5m`, `1h` or `auto`) to a querier API
request. The querier then uses the coarsest resolution allowed and fills gaps with finer data:

```sh
oc exec -n adsp-dev deploy/grafana -- curl -s -G 'http://thanos-query:10902/api/v1/query_range' \
  --data-urlencode 'query=sum(up)' --data-urlencode 'max_source_resolution=1h' \
  --data-urlencode "start=$(date -d '-60 days' +%s)" --data-urlencode "end=$(date +%s)" --data-urlencode 'step=1h'
```

### Storage and cost

Measured on 2026-12-11 from each Prometheus' 7 days of compacted blocks (`prometheus_tsdb_storage_blocks_bytes`):

| | dev | uat | prod |
|---|---|---|---|
| Head series | 123,047 | 105,613 | 2,603 |
| Samples per second | 1,466 | 2,832 | 73 |
| Raw blocks per day | 136 MB | 348 MB | 7.4 MB |
| Raw, at retention | 4.1 GB | 10.4 GB | 0.2 GB |
| 5m, at retention | 4.1 GB | 10.4 GB | 0.7 GB |
| 1h, at retention | 1.8 GB | 4.7 GB | 0.4 GB |
| Blocks awaiting compaction or deletion | 0.3 GB | 0.7 GB | < 0.1 GB |
| **Total** | **about 10 GB** | **about 26 GB** | **about 1.4 GB** |
| **Monthly cost (Hot, LRS)** | **about US$0.21** | **about US$0.52** | **about US$0.03** |

- Down-sampling adds data rather than saving space: 5m and 1h blocks are copies kept alongside the raw ones.
  A 5m block has about half the samples of raw but stores five aggregates that compress worse, and the same
  index, so it is estimated at the raw size per day, and 1h at 15%. Confirm both with
  `thanos tools bucket ls` (below) once the compactor has produced them.
- Prod has few series today because few services send metrics there. At uat's volume, prod with its longer
  retention would hold about 63 GB, about US$1.30 a month.
- Prices are Azure Blob Hot LRS in Canada Central: US$0.02 per GB-month, write and list operations US$0.055
  per 10,000, read operations far less. The sidecar writes a few objects per 2h block, and the compactor and
  store gateway list the container every few minutes, so operations stay well under US$1 a month. GRS
  redundancy roughly doubles the storage price.
- Blob soft delete keeps deleted blocks, and is billed, for its retention period. The compactor rewrites raw
  data about three times (8h, 2d and 14d blocks) and deletes the sources, so soft delete of N days adds about
  3 x (raw per day) x N: for 7 days, about 3 GB in dev and 7 GB in uat. If blob versioning were on, deleted
  blocks would be kept as versions with no lifecycle policy to remove them; `thanos-blob.cjs check` reports
  both before rollout.

### Checking it works

```sh
ns=adsp-dev
# Blocks in object storage, with their resolution (0, 300000 = 5m, 3600000 = 1h) and time range.
oc exec -n $ns deploy/thanos-compact -- thanos tools bucket ls -o wide --objstore.config-file=/etc/thanos/objstore.yml
# Data older than Prometheus' 7 days, through the querier.
oc exec -n $ns deploy/grafana -- curl -s -G 'http://thanos-query:10902/api/v1/query' \
  --data-urlencode 'query=count(up offset 10d)'
```

Watch these in the `Prometheus` datasource (job `thanos`):

| Metric | Healthy |
|---|---|
| `thanos_shipper_uploads_total`, `thanos_shipper_upload_failures_total` | Uploads rise every 2 hours; failures stay flat. |
| `thanos_compact_halted` | `0`. `1` means the compactor stopped, usually on overlapping blocks, and retention is not applied until it is fixed. |
| `thanos_compact_iterations_total` | Rises every `--wait-interval` (5m). |
| `thanos_objstore_bucket_operation_failures_total` | Flat. A rise on every component usually means the SAS expired or was revoked. |
| `thanos_bucket_store_blocks_loaded` | Rises as blocks are uploaded, and falls when the compactor replaces or deletes them. |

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

### Recording rules

`http_server_request_duration_milliseconds_bucket` carries every SDK label plus the per-pod labels,
about 40,000 series in UAT on 2026-12-14. A latency quantile over it for 6 hours took ~28s per query,
or failed with `too many samples` at a 15s step, so Grafana's 30s timeout left the panels empty.
`recording-rules.yml` in the Prometheus ConfigMap pre-aggregates it every 30s:

| Recorded series | Expression |
|---|---|
| `service_name_le:http_server_request_duration_milliseconds_bucket:rate2m` | `sum by (service_name, le) (rate(http_server_request_duration_milliseconds_bucket[2m]))` |

The HTTP latency panels in `adsp-service-telemetry.json` query it with
`avg_over_time(...[$__rate_interval])`. A recorded series has no history from before its rule was
deployed, so those panels read No data for earlier time ranges.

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

Tenant Grafana mounts the same `grafana-tenant-dashboards` ConfigMap, with its own provider config
`tenant-grafana-dashboard-provider`: provider `adsp-templates` loads it into the `ADSP Templates` folder
(uid `adsp-templates`) with UI updates and deletion off, so nobody can change a template there. There is
one copy of each dashboard, and a merged change reaches both Grafanas within about two minutes (the
kubelet refreshes the mounted ConfigMap, then the provider reloads it every 60 seconds), without a restart.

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
| `keycloak-security.json` | How many Keycloak sign-ins, sign-ups and token refreshes fail in each realm, and which addresses, clients and people cause them? |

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

`keycloak-security.json` has two sources. The first row reads the event counters of Keycloak from
Prometheus, through the scrape job `keycloak`. The other rows read the `SECURITY_EVENT` lines of
`access-service` from Loki, so they need the `Application Logs` datasource. Only dev has it, because only
dev sets `GRAFANA_LOKI_SERVICE`. In UAT and Prod those rows show an error, and the first row still works.
A counter starts when its first event occurs. Thus the trend queries also count a series that is new in
the time window, because `increase()` alone does not count the first event of a series.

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
multi-select variables so "All" also matches series where the label is absent. The `tenant` variable
of the tenant usage dashboards is the exception: see below.

### Tenant usage dashboards

`tenant-dashboards/` holds one dashboard per service with tenant usage metrics, in the platform
Grafana's `Tenant Usage` folder and tenant Grafana's `ADSP Templates` folder (CS-6054). They are built on the business counters each service records (see the metrics section of each
service's page in `docs/services/`), not on the SDK HTTP metrics.

| File | Answers |
|---|---|
| `adsp-form-service-tenant-usage.json` | How many forms does a tenant create, submit and delete, and how many drafts are open or inactive for 90 days? |
| `adsp-file-service-tenant-usage.json` | How many files and bytes does a tenant upload, download and delete, how many uploads fail, and how much is stored? |
| `adsp-event-service-tenant-usage.json` | How many events does a tenant send, by class and type, and how many submissions fail? |
| `adsp-notification-service-tenant-usage.json` | How many notifications does a tenant request and send, by channel and type, how many sends fail, and how long does sending take? |
| `adsp-pdf-service-tenant-usage.json` | How many PDFs does a tenant generate, by template, how many fail, and how long does generation take? |
| `adsp-tenant-usage-overview.json` | What did a tenant use across the services, and does anything need attention? The gateway lands here. |
| `adsp-tenant-failures.json` | What failed that the tenant can act on: notifications not delivered, failed uploads, PDFs and event submissions, and API server errors, and where? |
| `adsp-tenant-api-health.json` | How are a tenant's calls to platform APIs doing: requests, 4xx and 5xx responses and latency, by service and route? |
| `adsp-form-service-tenant-completion.json` | How many forms do applicants finish: created against submitted, drafts deleted, open and inactive drafts, by form definition? |
| `adsp-file-service-tenant-storage.json` | How much does a tenant store, how fast does it grow, and how much in 90 days at that rate? |
| `adsp-feedback-service-tenant-ratings.json` | How do users rate a tenant's sites: feedback, average rating, satisfied and dissatisfied shares, technical issues? |

The service dashboards have the same rows: **Summary** (stat panels for the selected time range),
**Trends** (one time series per metric, per interval of at least 1 hour), **Breakdown** (top 10 by type
or template), **Tenants** (a table of the summary values per tenant) and a collapsed **About these
metrics** with the metric definitions. The cross-service dashboards (overview, failures, API health)
follow the same layout with their own breakdowns. The **Tenant usage dashboards** menu at the top of
each opens the others with the same tenants and time range, and the overview's numbers link to the
service dashboards.

Tenants are shown by name: the `tenant` variable and the **Tenants** tables join `adsp_tenant_info`, which
the tenant service publishes (one series per tenant with `adsp_tenant_name`), and fall back to the
tenant ID for a tenant without one. `topk by (adsp_tenant_id) (1, ...)` keeps one name per tenant
while a rename is in flight.

They are written so the same file works in platform Grafana and in tenant Grafana:

- Every panel and query variable selects Prometheus through the `datasource` variable (`${datasource}`).
  Its regex hides `Cluster Prometheus`, which has no service metrics. In tenant Grafana the only data
  source is `Tenant metrics`, the tenant metrics filter.
- The `tenant` variable lists `adsp_tenant_id` values from the data, which in tenant Grafana are only the
  user's granted tenants. Its `allValue` is `.+`, so All matches every series with a tenant and not, as
  `.*` would, the file-service gauges recorded without one. Without an `allValue`, All with no listed
  tenants sends `adsp_tenant_id=~""`, which the filter's prom-label-proxy refuses.
- Metric names are exact, or listed as `{__name__=~"adsp_<service>_(a|b)"}`, and on the filter's approved
  list: the filter refuses any other name pattern and any other metric.
  `tools/observability/tenant-dashboards.test.mjs` checks these rules.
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

Grafana reads raw data through the Thanos querier, which keeps it for 30 days (see
[Long-term metrics](#long-term-metrics)). For a longer range the value before the range is no longer stored,
so a count falls back to each pod's whole counter value in the range and is not reliable. Use the
[tenant usage rollups](#tenant-usage-rollups) for longer ranges.

### Tenant usage rollups

Down-sampled data cannot reproduce the exact counts above: on 5m and 1h data `last_over_time` returns a window
average, and down-sampling keeps every pod series. So Prometheus records hourly and daily aggregates of the
tenant usage metrics (CS-6037), which are uploaded with the raw data and kept at every resolution. Dashboards
do not use them yet.

The rules are in the `tenant-usage-rollups.yml` key of the `prometheus` ConfigMap, generated from the metric
list in `tools/observability/tenant-usage-rollups.mjs`. To add a metric or label, edit that list and run
`node tools/observability/tenant-usage-rollups.mjs --write`; `node --test tools/observability/*.test.mjs`
fails when the template and the list differ. `tools/observability/tenant-usage-rollups.test.yml` is a
`promtool test rules` suite, run by the workflow on pull requests, with known counts for a collector replica
change, a pod replaced mid-day, a tenant without activity, a service whose metrics appear mid-day, two replicas
reporting a shared gauge, the `adsp-otel-demo` series that use the same names, and a two-day total.

| Recorded series | From | Value |
|---|---|---|
| `tenant:<counter>:delta1h`, `:delta1d` | the counters, and the `_sum` and `_count` of each histogram | Exact per-pod delta over the period, summed over pods: the dashboards' counting above, collector replicas deduplicated with `max without (instance)` first. |
| `tenant:<gauge>:last1h`, `:last1d` | `adsp_file_stored_files`, `adsp_file_stored_bytes`, `adsp_form_drafts_outstanding` | Value at the end of the period, `max` across replicas and pods. |
| `tenant:<gauge>:max1h`, `:max1d` | `adsp_notification_processing_duration_max_seconds`, `adsp_pdf_generation_duration_max_seconds` | `max_over_time` over the period. |
| `service:adsp_tenant_usage:available1h`, `:available1d` | any of the metrics above | `1` per `service_name` when any of its usage series existed in the period. |

Every rollup keeps `adsp_tenant_id`, `service_name` and the labels the dashboards break down by (for example
`file_type_id` and `source` for uploads), and drops the per-pod labels (`instance`, `service_instance_id`,
`exported_instance`, `service_version` and the SDK labels).

**Periods.** Hours are UTC hours. Days are Edmonton days, at the fixed UTC-6 offset, so a day runs from 06:00
UTC to 06:00 UTC the next day. Weeks and months are computed from the days at query time.

**Which period a sample holds.** A sample at time `t` holds the last period that ended at or before `t`: an
hourly sample at 14:20 UTC is 13:00 to 14:00, and a daily sample at any time from 06:00 UTC on the 12th to 06:00
UTC on the 13th is the Edmonton day of the 11th. Values are therefore constant from one boundary to the next,
so the 1h down-sampled copy keeps them exactly; read it with `max_over_time`, not `last_over_time`, which
returns the hour's average. Both groups run every 3 minutes with a 1-minute `query_offset`, so the last scrapes
of a period are stored before it is computed, and the newest sample is never older than Prometheus' 5-minute
lookback, so a plain instant query or graph has no gaps. A period's first sample arrives up to 4 minutes after
it ends.

**No activity versus no metric.** A tenant whose series existed in the period has a sample, `0` when nothing
happened. A tenant without a series in the period (no activity since its pods started) has no sample. Use
`service:adsp_tenant_usage:available*`: where the service is available and the tenant has no sample, the value
is 0; before the service's first available period, the metrics did not exist.

To read the hour that started at 13:00 UTC, query `max_over_time(<rollup>[1h])` at 15:00 UTC. To read the
Edmonton day of the 11th, query `max_over_time(<rollup>[1h])` at any hour from 07:00 UTC on the 12th to 06:00
UTC on the 13th. Over several days, take one sample per day:

```promql
# Uploads per tenant over the 30 Edmonton days that ended at 06:00 UTC yesterday, evaluated at 00:00 UTC today.
sum by (adsp_tenant_id) (
  sum_over_time(max_over_time(tenant:adsp_file_uploads_total:delta1d{service_name="file-service"}[1h])[30d:1d])
)
```

At each 00:00 UTC step the inner `max_over_time` picks the day that ended at 06:00 UTC the previous morning.
Combine days as each kind of rollup requires:

| Rollup | Week or month |
|---|---|
| `delta` (counts, bytes, histogram `_sum` and `_count`) | Sum of the days. |
| `last` (stored files and bytes, open drafts) | The last day's value. |
| Histogram average | Sum of `_sum` divided by sum of `_count`, never an average of daily averages. |
| `max` | Maximum of the days. |

Limits, the same as the dashboards': a counter that resets without a new pod (a container restart in the same
pod) loses the increments before the reset in that period, and a pod series with no sample in the 5 minutes
before a period starts is counted from 0. Each rollup is computed from the samples' scrape times, so an event
just before a boundary can fall into the next period. On 2026-12-11 in dev, every rule together took about
0.5 s per daily evaluation and a few milliseconds per hourly one, and the daily and hourly event counts matched
the dashboards' query for the same Edmonton day and hour exactly.
