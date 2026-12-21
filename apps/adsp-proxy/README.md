# ADSP proxy

The ADSP proxy receives ADSP API requests and forwards each request to a service. It finds the service from the `Host` header. In `on` mode, it also authorizes requests from registered applications (CS-6022). See [Authorization modes](#authorization-modes).

The proxy does these things:

- It keeps the `Host` header, the end-to-end headers and the body.
- It does not forward the headers that apply to one connection only, for example `Connection` and `Keep-Alive`. It also does not forward `Proxy-Authorization`, because it does no proxy authentication.
- It removes `X-ADSP-Authorization-Mode` from every request and upgrade. Only the proxy sets this header (CS-6022).
- In `on` mode, it adds `X-ADSP-Authorization-Mode: registered` only to a request whose application roles grant the endpoint's permission. It answers 401, 403 and 503 with `{ "errorMessage": "..." }` for the requests it rejects. It does not authorize WebSocket upgrades.
- It adds the caller address to `X-Forwarded-For`.
- It sets `X-Forwarded-Proto` and `X-Forwarded-Port` only when the request does not have them.
- It streams request and response bodies. It has no size limit.
- It forwards WebSocket and socket.io upgrades.
- It returns 421 for a host that is not in the host table, and for a malformed `Host`.
- It returns 408 when the client does not send the whole request within `REQUEST_TIMEOUT_MS`.
- It returns 502 when the service refuses the connection.
- It returns 504 when the service sends no data for `timeoutMs` before the response starts. For a request with an `Expect: 100-continue` header, it returns 502 instead.
- It closes the client connection when the service stops in the middle of a response.

The proxy does not add CORS headers, compression or security headers. It has no Route of its own.

## Configuration

| Variable                   | Default                             | Meaning                                                                                                     |
| -------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `HOST_TABLE`               | `[]`                                | The hosts to forward, as a JSON array. See the next section.                                                |
| `PORT`                     | `3333`                              | The port the proxy listens on.                                                                              |
| `LOG_LEVEL`                | `info`                              | The log level.                                                                                              |
| `REQUEST_TIMEOUT_MS`       | `310000`                            | The time a client has to send the whole request. See Timeouts.                                              |
| `SHUTDOWN_DELAY_MS`        | `5000`                              | After `SIGTERM`, the time the proxy continues to accept requests.                                           |
| `SHUTDOWN_DRAIN_MS`        | `110000`                            | After the delay, the maximum time for in-flight requests to finish.                                         |
| `UPSTREAM_IDLE_TIMEOUT_MS` | `4000`                              | The time after which the proxy closes a connection to a service that has no request. See Limits to revisit. |
| `KEYCLOAK_ROOT_URL`        | `https://access.adsp-dev.gov.ab.ca` | The Keycloak URL. The proxy gets the token of its service account there.                                    |
| `DIRECTORY_URL`            | `https://localhost:3331`            | The URL of the directory service.                                                                           |
| `CLIENT_SECRET`            | empty                               | The client secret of `urn:ads:platform:adsp-proxy` in the core realm.                                       |
| `CONFIGURATION_POLL_MS`    | `5000`                              | The time between two reads of the authorization configuration.                                              |
| `CONFIGURATION_MAX_AGE_MS` | `300000`                            | The configuration is stale when the proxy has not confirmed a part of it for this time.                     |
| `AUTHORIZATION_MODE`       | `off`                               | `off`, `observe` or `on`. See [Authorization modes](#authorization-modes).                                  |

### Host table

```json
[
  {
    "hosts": ["file-service.adsp-dev.gov.ab.ca", "file-service"],
    "upstream": "http://file-service-direct:3333",
    "timeoutMs": 960000
  }
]
```

- `hosts`: the `Host` values for this service, without a port. Each value is a host name or a bracketed IPv6 address. Each host can occur in one entry only. The match ignores case, a numeric port and one trailing dot. A `Host` with a port that is not 1 to 5 digits matches no entry.
- `upstream`: the Service to forward to, as `http://<service>-direct:<port>`. It must be one name that ends in `-direct`, so it is a Service in the same namespace. It cannot have a path, a query, a fragment or credentials, and it cannot be `adsp-proxy-direct`. If an entry breaks these rules, the proxy does not start.
- `timeoutMs`: optional. The default is 960000 (16 minutes).

The name rule is a naming convention. It does not prove that the Service sends traffic to the right pods. The test `src/deploymentConfig.spec.ts` checks that in CI. For each upstream in the host tables, the service's template must define a `<service>-direct` Service. That Service must select the service's own API pods.

Each environment has its table in `.openshift/environments/<env>/adsp-proxy.env`. That file also sets `REPLICAS` (2 in dev, 3 in uat). Production has no file, so it runs 0 proxy pods until the production story.

The proxy answers `GET /health` and `GET /live` itself when the `Host` is not in the table. Kubelet probes use the pod IP as the host, so they reach these endpoints. The readiness probe uses `/health`, and the liveness probe uses `/live`.

## How a service's traffic reaches the proxy

These services have the proxy parameters in their template, `.openshift/managed/<service>.yml`: file-service, pdf-service, calendar-service, audit-service, value-service, notification-service and form-service. Each template has two parameters for the proxy:

- `SERVICE_TARGET`, default the service name. When it is `adsp-proxy`, the Service with the service name selects the proxy pods. The Routes of the service and calls from other services then all go to the proxy.
- `PROXY_LOCK`, default `off`. When it is `on`, the API pods of the service have the label `adsp-proxy-lock: "on"`. The lockdown NetworkPolicy isolates pods with that label.

The `<service>-direct` Service always selects the API pods of the service. The proxy forwards to it. The host tables of dev and UAT have an entry for each of these services. An entry has no effect while the Service of the service selects its own pods.

The proxy listens on port 3333, and the lockdown NetworkPolicy lets traffic in on port 3333 only. So the API pods of each service listen on port 3333. The Service sends traffic to port 3333, or to the port name `http`, which is port 3333 on the proxy pods. The test `src/deploymentConfig.spec.ts` checks the parameters, the Services and the port for each service in a host table.

In dev, all 7 services set `SERVICE_TARGET=adsp-proxy` in their environment files, and only file-service also sets `PROXY_LOCK=on`. In UAT, only file-service sets the two parameters. In production, all services use the defaults.

The proxy supports these combinations:

| `SERVICE_TARGET` | `PROXY_LOCK` | State                                                                                                                 |
| ---------------- | ------------ | --------------------------------------------------------------------------------------------------------------------- |
| `<service>`      | `off`        | Before cutover.                                                                                                       |
| `adsp-proxy`     | `off`        | Cut over.                                                                                                             |
| `adsp-proxy`     | `on`         | Locked down. Only the proxy can reach the pods of the service.                                                        |
| `<service>`      | `on`         | Not valid. The Service selects pods that accept connections only from the proxy, so callers cannot reach the service. |

Move one row at a time, in the order of the table, and back in the reverse order. The test `src/deploymentConfig.spec.ts` fails when an environment file sets `PROXY_LOCK=on` without `SERVICE_TARGET=adsp-proxy`. When CS-6022 adds proxy authorization, one parameter with three values should replace these two parameters.

## Forwarded headers

The proxy keeps the behaviour that exists without it. It makes no decision on `X-Forwarded-*` headers. A caller can supply them, as a caller can today. The router appends to them, and the services trust them as before (`trust proxy: uniquelocal`). These headers are not authoritative. Authorization in the proxy or in a service must never use them.

## Timeouts

| Step                             | Limit                                                                                                                                         |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Router to proxy                  | The Route's server timeout. The file-service template sets no timeout annotation, so the router default applies.                              |
| Client sends the request headers | Proxy: 60 s (Node's `headersTimeout`).                                                                                                        |
| Client sends the request body    | Proxy: `REQUEST_TIMEOUT_MS`, default 310 s, then 408. file-service: 300 s (Node's default).                                                   |
| Proxy waits for the service      | `timeoutMs` of the host, default 960 s with no data, then 504. After the response starts, the proxy closes the connection instead.            |
| Download to the client           | The same `timeoutMs`. A client that stops reading also stops the data from the service, so the proxy closes the connection after `timeoutMs`. |
| Idle connection to the service   | Proxy: 4 s without a request, then the proxy closes it. The Node services close it after 5 s.                                                 |

The proxy deadline is 10 s longer than the deadline of the Node services, so the service stays the tighter limit. Calls from inside the cluster do not pass the router. For them, the proxy limits are the only limits before the service.

## Limits to revisit

- The proxy reuses connections to the service, and it closes a connection after 4 s without a request (`UPSTREAM_IDLE_TIMEOUT_MS`). The Node services close an idle connection after 5 s, so the proxy closes it first. If the service closes the connection first, the next request on it can get 502. Before a service with a keep-alive timeout under 5 s moves behind the proxy, lower this value.
- The host table is one line of JSON in each environment file. When more services move behind the proxy, move it into its own file.
- A request with `Expect: 100-continue` that times out gets 502, not 504, because `http-proxy` does not report the request to the service for it.

## Authorization configuration

In `observe` and `on` mode, the proxy reads three parts of its configuration with its service account. It reads them when it starts, and then every `CONFIGURATION_POLL_MS`:

- The application registry, from `GET /api/application-registration/v1/registry` of tenant-management-api. When the registry did not change, the response is 304.
- The tenant list, from the tenant service. The proxy reads it again only when the registry changes.
- The active revision of the permission catalogue (`platform:permission-catalogue`), from configuration-service. When no revision is active, the proxy uses an empty catalogue and logs a warning.

The proxy checks each part before it uses it. When a read fails or the data is not valid, the proxy keeps the last good part and logs the failure. It logs the same failure only once. Each request for the configuration has a timeout of 10 seconds. A new poll does not start while one runs.

- In `on` mode, `GET /health` returns 200 only after the first good load of all three parts. Until then, the pod is not ready. In `off` and `observe` mode, `GET /health` returns 200 when the proxy listens.
- When the proxy has not confirmed a part for `CONFIGURATION_MAX_AGE_MS`, the configuration is stale, and the proxy logs a warning. The pod stays ready, because all pods read the same services and go stale at the same time.
- `GET /live` returns 200 while the process runs. So the liveness probe does not restart a pod that cannot load its configuration.

### Authorization modes

`AUTHORIZATION_MODE` is set for each environment in `.openshift/environments/<env>/adsp-proxy.env`. The default is `off`.

|                                            | `off`           | `observe`                                  | `on`                                           |
| ------------------------------------------ | --------------- | ------------------------------------------ | ---------------------------------------------- |
| Starts the SDK and reads the configuration | No              | Yes                                        | Yes                                            |
| `GET /health` returns 200                  | When it listens | When it listens                            | After the first good load                      |
| Removes a caller's marker                  | Yes             | Yes                                        | Yes                                            |
| Adds the marker                            | Never           | Never                                      | When the roles grant the endpoint's permission |
| Rejects requests (401, 403, 503)           | Never           | Never. It logs the decision it would make. | Yes                                            |

In `on` mode, the proxy decides each request with an ADSP tenant token in this order. It forwards every other request with no marker.

1. It finds the tenant from the realm of the token's issuer. The realm must match exactly. An unknown realm is forwarded.
2. It finds the registration of the token's client (`azp`) for that tenant: the tenant's own registration, or a core registration whose scope has the tenant. No registration: forwarded. More than one: 403.
3. When the client has only a core registration and its scope does not have the tenant, the request is rejected with 403.
4. It verifies the token with the SDK, within 5 seconds. A token that is not valid: 401. An error or no answer: 503.
5. A registration that is turned off is forwarded with no marker.
6. It finds the permission of the endpoint in the catalogue. Not in the catalogue, or in more than one permission: 403.
7. When a role in `resource_access[azp].roles` of the token maps to that permission, it forwards the request with the marker. Otherwise: 403.

When the configuration is not loaded or is stale, a request with an ADSP tenant token gets 503.

A service trusts the marker only on a locked pod. There, it accepts the token without the service audience and skips its broad service-role check. Its tenant and resource checks still apply. See ADSP proxy authorization in `libs/adsp-service-sdk/README.md`.

To change an environment from `off` to `on`:

1. Do the steps in [Set up the proxy service account](#set-up-the-proxy-service-account).
2. Set `AUTHORIZATION_MODE=observe` in a pull request, and deploy the proxy.
3. Make sure that each pod logs `Loaded application registry revision` and `Loaded permission catalogue revision`. Look at the `In observe mode, the proxy would` lines for the registered applications.
4. Set `AUTHORIZATION_MODE=on` in a pull request, and deploy the proxy.

To turn it off, set `AUTHORIZATION_MODE=off`. Then every request gets the legacy checks of its service.

### Set up the proxy service account

Do these steps in each environment before you set `observe` or `on` there. In `on` mode without them, the proxy never becomes ready. The old pods keep serving and the rollout stops. Set the environment as the Runbook shows.

1. In the core realm, create the `application-registry-reader` role on the `urn:ads:platform:tenant-service` client, if it does not exist. Do not add it to a composite role.
2. In the core realm, create the `configuration-reader` role on the `urn:ads:platform:configuration-service` client, if it does not exist.
3. In the core realm, create the confidential client `urn:ads:platform:adsp-proxy`. Turn on service accounts, and turn off the standard flow.
4. Give the service account of `urn:ads:platform:adsp-proxy` the roles from steps 1 and 2.
5. Create the ConfigMap with the values that file-service uses:
   ```sh
   oc create configmap adsp-proxy \
     --from-literal=KEYCLOAK_ROOT_URL="$(oc exec deploy/file-service -- printenv KEYCLOAK_ROOT_URL)" \
     --from-literal=DIRECTORY_URL="$(oc exec deploy/file-service -- printenv DIRECTORY_URL)"
   ```
6. Create the Secret with the client secret of `urn:ads:platform:adsp-proxy`:
   ```sh
   oc create secret generic adsp-proxy --from-literal=CLIENT_SECRET='<client secret>'
   ```
7. After the proxy deploys, make sure that each pod is ready and loaded its configuration:
   ```sh
   oc rollout status deployment/adsp-proxy --timeout=120s
   oc get pods -l app=adsp-proxy
   for pod in $(oc get pods -l app=adsp-proxy -o name); do
     echo "$pod"; oc logs "$pod" | grep -E 'Loaded|no active revision|cannot load|not valid'
   done
   ```
   Expected: the rollout completes, and each pod is `1/1` ready. Each pod logs `Loaded application registry revision`. It also logs `Loaded permission catalogue revision`, or `has no active revision` when the environment has no active catalogue. A `cannot load` line before these lines is a failure that a later poll corrected.

## Runbook

Use this runbook after the team merges the change that adds the proxy, and after Delivery CI deploys `adsp-proxy` to dev and UAT. Do not do these steps from a branch that is not merged.

The runbook uses file-service. For another service in [How a service's traffic reaches the proxy](#how-a-services-traffic-reaches-the-proxy), use the service name in place of `file-service` in the commands and file names. The load test in step 4 is for file-service only.

The environment file `.openshift/environments/$ENV/file-service.env` holds the state of the cutover. Every file-service deploy applies it, including the monthly rebuild of all apps. Cutover and lockdown change this file first, in a small pull request. Merging the pull request does not start a deploy, so apply the change from the repository immediately after the merge. Then the cluster always matches the repository.

Rollback is the exception. It changes the cluster first with `oc`, because speed matters, and records the change in the file after.

Before you start, do the steps in [Set up the proxy service account](#set-up-the-proxy-service-account). Do these steps for one environment at a time: dev first, then UAT. Set the environment before you start:

```sh
ENV=dev
oc project adsp-$ENV
```

### 1. Prepare

1. Make sure that the proxy pods are ready:
   ```sh
   oc get pods -l app=adsp-proxy
   ```
   Expected: as many pods as `REPLICAS` in the environment's `adsp-proxy.env`, each `Running` and `1/1` ready.
2. Create the `file-service-direct` Service. This command applies only that Service from the file-service template, so the file-service pods do not restart:
   ```sh
   oc process -f .openshift/managed/file-service.yml -p INFRA_NAMESPACE=adsp-build -p NAMESPACE=adsp-$ENV -p DEPLOY_TAG=$ENV -o json \
     | jq '.items |= map(select(.kind == "Service" and .metadata.name == "file-service-direct"))' \
     | oc apply -f -
   ```
3. Make sure that `file-service-direct` selects the file-service pods:
   ```sh
   oc get endpoints file-service-direct -o jsonpath='{.subsets[*].addresses[*].targetRef.name}'
   ```
   Expected: every name starts with `file-service-`. Do not continue if the list is empty.
4. Open a tunnel to the proxy:
   ```sh
   oc port-forward svc/adsp-proxy 3333:3333
   ```
5. Open a tunnel to file-service in a second terminal:
   ```sh
   oc port-forward svc/file-service-direct 3334:3333
   ```
6. In a third terminal, send the same request through each tunnel. Do this for each host in the host table:
   ```sh
   HOST=file-service.adsp-dev.gov.ab.ca
   curl -s -H "Host: $HOST" localhost:3333/ | jq -S . > proxy.json
   curl -s -H "Host: $HOST" localhost:3334/ | jq -S . > direct.json
   diff proxy.json direct.json && echo same
   ```
   Expected: `same`.
7. Stop both tunnels.

### 2. Cut over

1. Make sure that no Delivery CI run deploys file-service to `$ENV` with the old setting after your merge. A deploy applies the environment file of the commit that started its run. So a run that started before your merge puts the old selector back. List the open runs and the state of their file-service deploy to `$ENV`:
   ```sh
   JOB=$([ "$ENV" = uat ] && echo "deployStaging (file-service)" || echo "deployDev (file-service)")
   for id in $(gh run list --repo GovAlta/adsp-monorepo --workflow "Delivery CI" --limit 10 --json databaseId,status -q '.[] | select(.status != "completed") | .databaseId'); do
     gh run view $id --repo GovAlta/adsp-monorepo --json headSha,createdAt,jobs \
       -q "\"$id \(.headSha[0:9]) \(.createdAt) \" + ([.jobs[] | select(.name == \"$JOB\") | .conclusion // .status][0] // \"not started\")"
   done
   ```
   Continue when each run shows `success` or `failure`. For UAT, `not started` means that the run waits at the `Staging-gate` approval. Ask the approver not to approve such a run until you finish the cutover. If a run deploys file-service to `$ENV` after your merge, do step 3 again after that deploy.
2. Open a pull request that adds this line to `.openshift/environments/$ENV/file-service.env`, and merge it:
   ```sh
   SERVICE_TARGET=adsp-proxy
   ```
3. Pull `main`, then apply the `file-service` Service from the repository. This command applies only that Service, so the file-service pods do not restart:
   ```sh
   oc process -f .openshift/managed/file-service.yml --param-file .openshift/environments/$ENV/file-service.env \
     -p INFRA_NAMESPACE=adsp-build -p NAMESPACE=adsp-$ENV -p DEPLOY_TAG=$ENV -o json \
     | jq '.items |= map(select(.kind == "Service" and .metadata.name == "file-service"))' \
     | oc apply -f -
   ```
4. Make sure that the Service now uses the proxy pods:
   ```sh
   oc get endpoints file-service -o jsonpath='{.subsets[*].addresses[*].targetRef.name}'
   ```
   Expected: every name starts with `adsp-proxy-`.

### 3. Check after cutover

1. Make sure that links do not change. Use the public host of the environment:
   ```sh
   curl -s https://file-service.adsp-dev.gov.ab.ca/ | jq -r ._links.self.href
   ```
   Expected: `https://file-service.adsp-dev.gov.ab.ca/`.
2. Make sure that the proxy forwards requests:
   ```sh
   oc logs -l app=adsp-proxy --tail=20 | grep 'Proxied request'
   ```
   Expected: lines with `"target":"file-service-direct:3333"`.
3. Upload and download a 100 MiB file through the public host. Cloudflare is in front of the public host, and it rejected an upload of 1 GiB with `413`.
4. Generate a PDF in TMW and download it. pdf-service stores the PDF through file-service, so this checks a call from another service.
5. Count the failed and incomplete requests in the last 10 minutes:
   ```sh
   oc logs -l app=adsp-proxy --since=10m | grep -c -E 'Upstream request failed|Upstream response ended early'
   ```
   Expected: `0`.
6. Run the file-service and pdf-service regression scenarios of the Cypress suite (`apps/tenant-management-webapp-e2e`). The `e2e` workflow runs them against the environment. Use `ENVIRONMENT=staging` for UAT:
   ```sh
   E2E_ENV=$([ "$ENV" = uat ] && echo staging || echo $ENV)
   gh workflow run e2e.yml --repo GovAlta/adsp-monorepo -f APP=tenant-management-webapp -f ENVIRONMENT=$E2E_ENV \
     -f TAGS='(@file-service or @pdf-service) and @regression and not @ignore'
   gh run watch --repo GovAlta/adsp-monorepo $(gh run list --repo GovAlta/adsp-monorepo --workflow e2e.yml --limit 1 --json databaseId -q '.[0].databaseId')
   ```
   Expected: the run passes. Run it once before cutover too, so that a failure that also occurs without the proxy is not counted against it.

### 4. Load test

The test has two parts. Run each part before cutover, when traffic goes directly to file-service, and again after cutover. Then compare the results.

#### Part A: many connections with small files

The local Artillery CLI does not start in this repository (a `csv-parse` module error). Use the container image that the CI workflow uses.

1. Set the end rate of the ramp and the name of the run. Use the same `RAMP_TO` for every run, before and after cutover, in dev and in UAT:
   ```sh
   RAMP_TO=10
   RUN=direct   # Before cutover. Use RUN=proxy after cutover.
   ```
   At the end of the ramp, Artillery starts 10 virtual users each second. Each virtual user sends 1 or 2 requests. The pass criteria compare the proxy with the direct run at the same load, so the value does not have to match production traffic. Do not increase the value. At about 20 virtual users each second, file-service in dev stops responding, also without the proxy.
2. Run the test. It uses the small `logo.png` file. Like the existing load test, it uploads files to the `artillery-load-test` file type.
   ```sh
   mkdir -p reports
   docker run --rm -it -v "$PWD":/repo -w /repo -e ARTILLERY_CLIENT_SECRET artilleryio/artillery:latest \
     run tests/file-service/load.yml --environment $ENV \
     --overrides "{\"config\":{\"phases\":[{\"name\":\"ramp\",\"duration\":300,\"arrivalRate\":1,\"rampTo\":$RAMP_TO}]}}" \
     --output reports/file-service-$ENV-small-$RUN.json
   ```
3. Compare `reports/file-service-$ENV-small-direct.json` with `reports/file-service-$ENV-small-proxy.json`. The proxy passes when all of these are true:
   - The error rate is not higher than the direct run.
   - The p95 latency is not more than 10% higher than the direct run.
   - No connections drop.

#### Part B: a few large files

Use files of 100 MiB, not larger. file-service keeps the whole upload in memory to detect the file type, and each pod has a memory limit of `1Gi`. A 1 GiB upload stops the pod with `OOMKilled`, also without the proxy.

1. Create a 100 MiB test file. Git ignores `*.bin` files in this folder.
   ```sh
   head -c 100M /dev/urandom > tests/file-service/files/proxy-load-100m.bin
   ```
2. Define a function that gets a token for the load test client:
   ```sh
   IFS=, read -r KEYCLOAK_URL REALM _ CLIENT_ID _ < <(sed -n 2p tests/artillery.$ENV.csv)
   token() {
     curl -s -X POST "$KEYCLOAK_URL/auth/realms/$REALM/protocol/openid-connect/token" \
       -d grant_type=client_credentials -d client_id=$CLIENT_ID -d client_secret=$ARTILLERY_CLIENT_SECRET | jq -r .access_token
   }
   HOST=$([ "$ENV" = uat ] && echo file-service.adsp-uat.alberta.ca || echo file-service.adsp-dev.gov.ab.ca)
   ```
   This is the public host of the environment. Cloudflare is in front of it. Cloudflare accepts an upload of 100 MiB, but it rejected an upload of 1 GiB with `413`. Use the same host for the direct run and for the proxy run.
3. In a second terminal, record the proxy memory every 10 seconds while steps 4 to 6 run:
   ```sh
   while true; do oc adm top pods -l app=adsp-proxy --no-headers; sleep 10; done
   ```
4. Upload 3 copies at the same time:
   ```sh
   TOKEN=$(token)
   for i in 1 2 3; do
     curl -s -o reports/large-$i.json -w "upload $i: %{http_code} %{size_upload} bytes in %{time_total} s\n" \
       -H "Authorization: Bearer $TOKEN" -F type=artillery-load-test -F file=@tests/file-service/files/proxy-load-100m.bin \
       https://$HOST/file/v1/files &
   done; wait; jq -r .id reports/large-*.json
   ```
   Expected: each `upload` line shows `200`, then 3 file IDs.
5. Wait until file-service finishes the virus scan of each file. Until then, a download returns `400` with `File scan pending.`. Repeat this command until it shows `true` 3 times:
   ```sh
   TOKEN=$(token)
   for i in 1 2 3; do
     curl -s -H "Authorization: Bearer $TOKEN" https://$HOST/file/v1/files/$(jq -r .id reports/large-$i.json) | jq .scanned
   done
   ```
6. Download the 3 files at the same time:
   ```sh
   TOKEN=$(token)
   for i in 1 2 3; do
     curl -s -o /dev/null -w "download $i: %{http_code} %{size_download} bytes in %{time_total} s\n" \
       -H "Authorization: Bearer $TOKEN" https://$HOST/file/v1/files/$(jq -r .id reports/large-$i.json)/download &
   done; wait
   ```
   Expected: each line shows `200` and `104857600 bytes`.
7. Delete the uploaded files and the test file:
   ```sh
   TOKEN=$(token)
   for i in 1 2 3; do curl -s -X DELETE -H "Authorization: Bearer $TOKEN" https://$HOST/file/v1/files/$(jq -r .id reports/large-$i.json); done
   rm tests/file-service/files/proxy-load-100m.bin reports/large-*.json
   ```
8. Record the `upload` and `download` times. For the direct run, do not do step 3. Compare the median of the 3 upload times, and the median of the 3 download times, with the direct run. The proxy passes when each median is not more than 10% longer than in the direct run, and the proxy memory stays flat. The times can change a lot from one run to the next. If a median is more than 10% longer, run Part B again. The proxy fails only if the second run is also more than 10% longer.

### 5. Lock down

Do this only after file-service runs through the proxy without errors for the soak period that the team agrees.

1. Make sure that no other NetworkPolicy selects the file-service API pods. Allow rules from all policies that select a pod add together, so such a policy would also let other callers reach the pods. This command prints each policy that selects a file-service API pod:
   ```sh
   POD=$(oc get pods -l app=file-service,component=api -o name | head -1)
   oc get networkpolicy -o json \
     | jq -r '.items[] | [.metadata.name, ([(.spec.podSelector.matchLabels // {} | to_entries[] | "\(.key)=\(.value)"), (.spec.podSelector.matchExpressions // [] | .[] | if .operator == "In" then "\(.key) in (\(.values | join(",")))" elif .operator == "NotIn" then "\(.key) notin (\(.values | join(",")))" elif .operator == "Exists" then .key else "!\(.key)" end)] | join(","))] | @tsv' \
     | while IFS=$'\t' read -r name selector; do
         if [ -z "$selector" ] || oc get pods -l "$selector" -o name | grep -qx "$POD"; then echo "$name"; fi
       done
   ```
   Expected: no output. If the command prints a name, do not continue until the team decides what to do with that policy.
2. Apply the policy. It has no effect until a pod has the lock label. If you applied an earlier version, this command updates it:
   ```sh
   oc apply -f .openshift/network/adsp-proxy-lock.yml
   ```
3. Open a pull request that adds `PROXY_LOCK=on` to `.openshift/environments/$ENV/file-service.env`, and merge it.
4. Pull `main`, then apply the file-service template from the repository with the steps in `.openshift/environments/README.md` (Applying changes), with `APP=file-service`. Before `oc apply`, read the `oc diff` output. Expected: the `adsp-proxy-lock` label changes from `off` to `on`, plus the image lines that every deploy shows. If the diff shows other changes, stop and find out why. The rollout replaces the file-service API pods one at a time.
5. Make sure that a pod other than the proxy cannot connect to file-service directly. This command runs in a `verify-service` pod:
   ```sh
   oc exec deploy/verify-service -- node -e "require('http').get('http://file-service-direct:3333/', (r) => console.log(r.statusCode)).on('error', (e) => console.log(e.code)).setTimeout(5000, function () { console.log('timeout'); this.destroy(); })"
   ```
   Expected: the first line is `timeout`. The policy drops the connection. It does not return 403.
6. Make sure that the same pod can connect through the proxy:
   ```sh
   oc exec deploy/verify-service -- node -e "require('http').get('http://file-service:3333/', (r) => console.log(r.statusCode)).on('error', (e) => console.log(e.code))"
   ```
   Expected: `200`.
7. Do the checks in section 3 again.

### 6. Roll back

Rollback is for a problem, so it changes the cluster first and records the change after. Make sure that no file-service deploy runs while you roll back. Do the steps in this order. If a file-service pod has the lock label and the Service selects it directly, the router cannot reach that pod.

1. If the pods have the lock label, set the label to `off` on the running pods. The NetworkPolicy change takes effect immediately:
   ```sh
   oc label pods -l app=file-service,component=api adsp-proxy-lock=off --overwrite
   ```
   file-service ignores the marker after the kubelet updates the pod labels file in the pod, usually within 2 minutes. Do step 3 only after step 2 is complete, so that no unlocked pod that still trusts the marker gets public traffic.
2. If the pod template has the lock label, set it to `off`. New pods then also start without the lock:
   ```sh
   oc patch deployment file-service --type merge -p '{"spec":{"template":{"metadata":{"labels":{"adsp-proxy-lock":"off"}}}}}'
   oc rollout status deployment/file-service
   ```
3. Point the `file-service` Service back at the file-service pods:
   ```sh
   oc patch svc file-service --type merge -p '{"spec":{"selector":{"app":"file-service","component":"api"}}}'
   ```
4. Make sure that every endpoint name starts with `file-service-`:
   ```sh
   oc get endpoints file-service -o jsonpath='{.subsets[*].addresses[*].targetRef.name}'
   ```
5. Record the change: open a pull request that deletes the `SERVICE_TARGET` and `PROXY_LOCK` lines from `.openshift/environments/$ENV/file-service.env`, and merge it. Until it merges, the next file-service deploy points the Service at the proxy again.

The `adsp-proxy-lock` policy has no effect on pods without the label. Delete it only when no service uses it:

```sh
oc delete networkpolicy adsp-proxy-lock
```

## Logs

The proxy writes one `Proxied request.` line for each forwarded request. The fields are `target`, `method`, `path`, `status`, `complete`, `durationMs` and `bytes`. The `path` field has no query string. `complete` is `false` when the response did not finish. The proxy never writes the `Authorization` header, cookies or query strings to the log.

These lines show a problem:

- `Rejected request for a host that is not in the host table.` shows a `Host` that the table does not have.
- `Upstream request failed.` shows a 502, a 504, or a connection that closed before the response started.
- `Upstream response ended early.` shows a service that stopped in the middle of a response.
- `Client connection failed during an upgrade.` shows a client that left during a WebSocket upgrade.

## Test locally

`compose.local.yml` runs the built proxy in Docker, on the same base image as production. Two test services stand in for real ones:

- `file-service-direct` echoes each request back, with its request line, headers and body. It also accepts WebSocket upgrades.
- `push-service-direct` is a socket.io server. It uses the `socket.io` package from this repository.

The stack does not include the OpenShift parts: the Service swap and the lockdown NetworkPolicy. It runs in `off` mode, the default, so the proxy does not read its authorization configuration, and `GET /health` returns 200.

1. Build the proxy, then start the stack from the repository root:
   ```sh
   npx nx build adsp-proxy
   docker compose -f apps/adsp-proxy/compose.local.yml up -d
   ```
2. Send a request through the proxy. The response shows the request that the service received:
   ```sh
   curl -s -H 'Host: file-service.local' -H 'Authorization: Bearer test-token' 'localhost:3333/file/v1/files?x=1'
   ```
   Expected: the same `Host` and `Authorization`, plus `X-Forwarded-For`, `X-Forwarded-Port` and `X-Forwarded-Proto`.
3. Send a request for a host that is not in the table:
   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: other.example' localhost:3333/
   ```
   Expected: `421`.
4. Upload 1 GiB through the proxy, and record the proxy memory while it runs:
   ```sh
   head -c 1G /dev/zero | curl -s -o /dev/null -w '%{http_code}\n' -T - -H 'Host: file-service.local' localhost:3333/upload &
   sleep 2; docker stats --no-stream adsp-proxy-local-proxy-1; wait
   ```
   Expected: `200`. The memory stays near its idle value, because the proxy streams the body.
5. Do the socket.io checks:
   ```sh
   NODE_PATH=$PWD/node_modules node apps/adsp-proxy/local/socketio-client.js
   ```
   Expected: 3 lines without `error`. The first line shows `"first":"polling"` and `"transport":"websocket"`, so the connection upgraded. Each line shows `"token":"test-token"`, so the handshake auth payload arrived unchanged.
6. Stop the stack:
   ```sh
   docker compose -f apps/adsp-proxy/compose.local.yml down
   ```

## Development

```sh
npx nx test adsp-proxy
npx nx build adsp-proxy
HOST_TABLE='[]' node dist/apps/adsp-proxy/main.js
```
