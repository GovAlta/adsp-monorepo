# ADSP proxy

The ADSP proxy receives ADSP API requests and forwards each request to a service. It finds the service from the `Host` header. It does not check tokens or permissions. CS-6022 adds that later.

The proxy does these things:

- It keeps the `Host` header, the end-to-end headers and the body.
- It does not forward the headers that apply to one connection only, for example `Connection` and `Keep-Alive`.
- It adds the caller address to `X-Forwarded-For`.
- It sets `X-Forwarded-Proto` and `X-Forwarded-Port` only when the request does not have them.
- It streams request and response bodies. It has no size limit.
- It forwards WebSocket and socket.io upgrades.
- It returns 421 for a host that is not in the host table.
- It returns 502 when the service refuses the connection.
- It returns 504 when the service sends no data for `timeoutMs` before the response starts. For a request with an `Expect: 100-continue` header, it returns 502 instead.
- It closes the client connection when the service stops in the middle of a response.

The proxy does not add CORS headers, compression or security headers. It has no Route of its own.

## Configuration

| Variable            | Default  | Meaning                                                             |
| ------------------- | -------- | ------------------------------------------------------------------- |
| `HOST_TABLE`        | `[]`     | The hosts to forward, as a JSON array. See the next section.        |
| `PORT`              | `3333`   | The port the proxy listens on.                                      |
| `LOG_LEVEL`         | `info`   | The log level.                                                      |
| `SHUTDOWN_DELAY_MS` | `5000`   | After `SIGTERM`, the time the proxy continues to accept requests.   |
| `SHUTDOWN_DRAIN_MS` | `110000` | After the delay, the maximum time for in-flight requests to finish. |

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

- `hosts`: the `Host` values for this service. The match ignores case, the port and one trailing dot. Each host can occur in one entry only.
- `upstream`: the Service to forward to. It must use `http`. The first DNS label must end in `-direct`. If it does not, the proxy does not start. This rule prevents a request from looping back to the proxy.
- `timeoutMs`: optional. The default is 960000 (16 minutes).

Each environment has its table in `.openshift/environments/<env>/adsp-proxy.env`. That file also sets `REPLICAS=3`. Production has no file, so it runs 0 proxy pods until the production story.

The proxy answers `GET /health` itself when the `Host` is not in the table. Kubelet probes use the pod IP as the host, so they reach this endpoint.

## How file-service traffic reaches the proxy

`.openshift/managed/file-service.yml` has two parameters for the proxy:

- `SERVICE_TARGET`, default `file-service`. When it is `adsp-proxy`, the `file-service` Service selects the proxy pods. The public Route, the `apps.aro-01` Route and calls from other services then all go to the proxy.
- `PROXY_LOCK`, default `off`. When it is `on`, the file-service API pods have the label `adsp-proxy-lock: "on"`. The lockdown NetworkPolicy isolates pods with that label.

The `file-service-direct` Service always selects the file-service API pods. The proxy forwards to it.

Changes under `.openshift/` do not start a deploy. The runbook uses `oc` commands to make each change now. It also adds the change to the environment file, so that the next deploy keeps it.

## Runbook

Use this runbook after the team merges the change that adds the proxy, and after Delivery CI deploys `adsp-proxy` to dev and UAT. Do not do these steps from a branch that is not merged.

Each step changes the cluster with `oc`, and the change takes effect immediately. Some steps also need a small follow-up pull request that changes one line in `.openshift/environments/$ENV/file-service.env`. That pull request records the change, so that the next file-service deploy keeps it. Merging it does not start a deploy. Always make the `oc` change first and merge the pull request after it. If the pull request merges first, the next file-service deploy makes the change at a time that nobody chose.

Do these steps for one environment at a time: dev first, then UAT. Set the environment before you start:

```sh
ENV=dev
oc project adsp-$ENV
```

### 1. Prepare

1. Make sure that the proxy pods are ready:
   ```sh
   oc get pods -l app=adsp-proxy
   ```
   Expected: 3 pods, each `Running` and `1/1` ready.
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

1. Point the `file-service` Service at the proxy:
   ```sh
   oc patch svc file-service --type merge -p '{"spec":{"selector":{"app":"adsp-proxy","component":"api"}}}'
   ```
2. Make sure that the Service now uses the proxy pods:
   ```sh
   oc get endpoints file-service -o jsonpath='{.subsets[*].addresses[*].targetRef.name}'
   ```
   Expected: every name starts with `adsp-proxy-`.
3. Record the change: open a pull request that adds this line to `.openshift/environments/$ENV/file-service.env`, and merge it. Until it merges, the next file-service deploy points the Service back at the file-service pods.
   ```sh
   SERVICE_TARGET=adsp-proxy
   ```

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
3. Upload and download a file of several GB through the public host.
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

1. Set `RAMP_TO` to twice the peak number of file-service requests per second in production. Get the peak from Grafana.
2. Run the test. It uses the small `logo.png` file. Like the existing load test, it uploads files to the `artillery-load-test` file type.
   ```sh
   mkdir -p reports
   docker run --rm -it -v "$PWD":/repo -w /repo -e ARTILLERY_CLIENT_SECRET artilleryio/artillery:latest \
     run tests/file-service/load.yml --environment $ENV \
     --overrides "{\"config\":{\"phases\":[{\"name\":\"ramp\",\"duration\":300,\"arrivalRate\":1,\"rampTo\":$RAMP_TO}]}}" \
     --output reports/file-service-$ENV-small.json
   ```
3. Compare the reports from before and after cutover. The proxy passes when all of these are true:
   - The error rate is not higher than the direct run.
   - The p95 latency is not more than 10% higher than the direct run.
   - No connections drop.

#### Part B: a few large files

file-service ends an upload that takes more than about 5 minutes, so a 1 GiB upload needs about 30 Mbps or more from your computer.

1. Create a 1 GiB test file. Git ignores `*.bin` files in this folder.
   ```sh
   head -c 1G /dev/urandom > tests/file-service/files/proxy-load-1g.bin
   ```
2. Define a function that gets a token for the load test client:
   ```sh
   IFS=, read -r KEYCLOAK_URL REALM _ CLIENT_ID _ < <(sed -n 2p tests/artillery.$ENV.csv)
   token() {
     curl -s -X POST "$KEYCLOAK_URL/auth/realms/$REALM/protocol/openid-connect/token" \
       -d grant_type=client_credentials -d client_id=$CLIENT_ID -d client_secret=$ARTILLERY_CLIENT_SECRET | jq -r .access_token
   }
   HOST=file-service.adsp-dev.gov.ab.ca
   ```
3. In a second terminal, record the proxy memory every 10 seconds while the next two steps run:
   ```sh
   while true; do oc adm top pods -l app=adsp-proxy --no-headers; sleep 10; done
   ```
4. Upload 3 copies at the same time:
   ```sh
   TOKEN=$(token)
   for i in 1 2 3; do
     curl -s -H "Authorization: Bearer $TOKEN" -F type=artillery-load-test -F file=@tests/file-service/files/proxy-load-1g.bin \
       https://$HOST/file/v1/files | jq -r .id > reports/large-$i.id &
   done; wait; cat reports/large-*.id
   ```
   Expected: 3 file IDs.
5. Download the 3 files at the same time:
   ```sh
   TOKEN=$(token)
   for i in 1 2 3; do
     curl -s -o /dev/null -w "download $i: %{http_code} %{size_download} bytes in %{time_total} s\n" \
       -H "Authorization: Bearer $TOKEN" https://$HOST/file/v1/files/$(cat reports/large-$i.id)/download &
   done; wait
   ```
   Expected: each line shows `200` and `1073741824 bytes`.
6. Delete the uploaded files and the test file:
   ```sh
   TOKEN=$(token)
   for i in 1 2 3; do curl -s -X DELETE -H "Authorization: Bearer $TOKEN" https://$HOST/file/v1/files/$(cat reports/large-$i.id); done
   rm tests/file-service/files/proxy-load-1g.bin reports/large-*.id
   ```
7. The proxy passes when the times are not more than 10% longer than the direct run, and the proxy memory stays flat.

### 5. Lock down

Do this only after file-service runs through the proxy without errors for the soak period that the team agrees.

1. Make sure that no NetworkPolicy in the namespace selects every pod. Allow rules from all policies that select a pod add together, so such a policy would also let other callers reach the file-service pods:
   ```sh
   oc get networkpolicy -n adsp-$ENV -o json | jq -r '.items[] | select(.spec.podSelector == {}) | .metadata.name'
   ```
   Expected: no output. If the command prints a name, do not continue until the team decides what to do with that policy.
2. Apply the policy. It has no effect until a pod has the lock label. If you applied the policy before, this command changes nothing:
   ```sh
   oc apply -f .openshift/network/adsp-proxy-lock.yml
   ```
3. Add the label to the pod template. This replaces the file-service API pods one at a time:
   ```sh
   oc patch deployment file-service --type merge -p '{"spec":{"template":{"metadata":{"labels":{"adsp-proxy-lock":"on"}}}}}'
   oc rollout status deployment/file-service
   ```
4. Record the change: open a pull request that adds `PROXY_LOCK=on` to `.openshift/environments/$ENV/file-service.env`, and merge it. Until it merges, the next file-service deploy starts the pods without the lock.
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

Make sure that no file-service deploy runs while you roll back. Do the steps in this order. If a file-service pod has the lock label and the Service selects it directly, the router cannot reach that pod.

1. If the pods have the lock label, set the label to `off` on the running pods. This takes effect immediately:
   ```sh
   oc label pods -l app=file-service,component=api adsp-proxy-lock=off --overwrite
   ```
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

The stack does not include the OpenShift parts: the Service swap and the lockdown NetworkPolicy.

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
