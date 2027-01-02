# ADSP alerting

Alert rules and notification routing for the `adsp-dev`, `adsp-uat` and `adsp-prod` namespaces.
Alerts are delivered by email to the addresses in `EMAIL_TO` of `params/<env>.env` and to the
Slack channel of each environment. In prod, alerts labelled `page: 'true'` also page the on-call
person through PagerDuty (see [Paging](#paging)).

```
.openshift/monitoring/
├── rules/<service>.yaml        # Alert rules, one OpenShift Template per service
├── rules/availability.yaml     # P1 availability alerts that page on-call
├── alertmanager-config.yaml    # AlertmanagerConfig alertmanager-<namespace> (email + Slack)
├── alertmanager-pagerduty.yaml # AlertmanagerConfig alertmanager-<namespace>-pagerduty (paging)
├── params/<env>.env            # Parameters shared by every template, per environment
├── alert-settings.js           # Checks the Keycloak alert settings from the cluster
├── apply-manifests.sh          # Applies one environment without private values in the log
└── render-manifests.sh         # Renders one environment; used by CI and locally
```

Every file is an OpenShift Template processed with `params/<env>.env`, so the same rule or
receiver ships to every environment and only parameters differ. Templates ignore parameters they
do not declare, so per-service thresholds (for example `FORM_SERVICE_RESTART_THRESHOLD=3`) live in
the same params files. Param files treat `#` as a comment: values must not contain it, which is why
`SLACK_CHANNEL` omits the leading `#`.

## Keycloak alert settings

This repository is public. The thresholds and lists of the Keycloak security alerts would show an attacker how to
stay below the limits. Thus they are in the ConfigMap `access-service-alert-settings` in each `adsp-<env>` namespace.
Do not write a real value in a file, a pull request or an issue.

The workflow reads the ConfigMap before it renders the rules. `alert-settings.js` checks each key. An error names the
known key, but not the value and not the name of an unknown key. **If the ConfigMap is missing or has a wrong value, the
workflow stops and applies no rules for any service.** All keys are necessary:

| Key                                 | Value                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------- |
| `MANY_CLIENTS_SEVERITY`             | `info` or `warning`. `info` does not notify                                        |
| `LOGIN_AFTER_FAILURES_SEVERITY`     | The same                                                                           |
| `UNAPPROVED_CREATOR_SEVERITY`       | The same                                                                           |
| `NEW_ACCOUNT_SECOND_IP_SEVERITY`    | The same                                                                           |
| `MANY_FAILURES_SEVERITY`            | The same                                                                           |
| `SCRIPTED_SIGNUP_SEVERITY`          | The same                                                                           |
| `SIGN_IN_FROM_POD_SEVERITY`         | The same                                                                           |
| `MANY_CLIENTS_MIN_CLIENTS`          | Different clients from one address in 10 minutes                                   |
| `MANY_CLIENTS_MIN_FAILED`           | How many of those clients had a failure                                            |
| `LOGIN_AFTER_FAILURES_MIN_FAILURES` | Failures in 15 minutes before a success starts the alert                           |
| `NEW_ACCOUNT_MAX_AGE_HOURS`         | An account is new below this age. The maximum is 24                                |
| `MANY_FAILURES_PER_IP`              | Failures from one address in 5 minutes                                             |
| `MANY_FAILURES_TOTAL`               | Failures from all addresses in 5 minutes                                           |
| `SCRIPTED_SIGNUP_MIN_PER_IP`        | Sign-ups from one address in 1 hour                                                |
| `EXCLUDED_IPS`                      | Known addresses, with a comma between them, as the log shows them. No ranges       |
| `APPROVED_CREATORS`                 | Client IDs of service accounts that can create users, clients and roles            |
| `NOISY_REFRESH_CLIENTS`             | Client IDs whose failed refreshes do not count                                     |

To create the ConfigMap, write one `KEY=value` line for each key in a file outside the repository. Then run:

```sh
oc create configmap access-service-alert-settings -n adsp-<env> --from-env-file=<file>
```

A list can be empty. To change a value:

1. Edit the key:

   ```sh
   oc edit configmap/access-service-alert-settings -n adsp-<env>
   ```

2. Run the **Monitoring configuration** workflow on `main` for that environment. A restart is not necessary.

## Routing

| Severity         | First notification | Repeat while firing |
| ---------------- | ------------------ | ------------------- |
| `critical`       | immediately        | 30m                 |
| `warning`        | after 1m           | 2h                  |
| other or missing | after 30s          | 4h                  |
| `info`           | not notified       | -                   |

- Alerts are grouped by `alertname` and `service`, so pods of one service firing together arrive as
  one notification that lists each pod.
- A firing `critical` alert suppresses `warning` alerts for the same service and pod.
- Resolved alerts are notified with `[RESOLVED]` in the title.
- The operator restricts the configuration to its own namespace; other namespaces are unaffected.

Notifications are written for whoever is on call, possibly in the middle of the night. A firing
alert shows, in order:

1. **What's happening**: the `description`.
2. **Impact**: who or what is affected (`impact`).
3. **First steps**: the first checks to make (`first_steps`).
4. **Runbook**: a link to this alert's own runbook (`runbook_url`).
5. Service, namespace, pod, container, severity and start time (UTC), each on its own line in both
   email and Slack, with links to the pod logs, a pod log search and the namespace's alerts in the
   console.

A resolved alert shows the same details with its end time instead of the impact and first steps.

Log-based alerts are counts, so they cannot carry the log line itself: put what happened and
`{{ $value }}` in the description, and use the log links for the details.

Deploy the log rules before or alongside the service images. The collector's `message` contains
the application line. The rules use `fromJson` to reconstruct `level: message` from structured
logs and keep plain or ANSI-prefixed Winston text unchanged during rollout and rollback.
The collector's own `level` is not authoritative. Tenant Management exclusions apply to the
application message, not other JSON fields.

To find all services for a trace in Dev, substitute its 32-character trace ID:

```logql
{kubernetes_namespace_name="adsp-dev"} |= "4bf92f3577b34da6a3ce929d0e0e4736"
  | json app_message="message" | __error__=""
  | line_format "{{.app_message}}" | json trace_id="trace_id", service="service", span_id="span_id"
  | __error__="" | trace_id="4bf92f3577b34da6a3ce929d0e0e4736"
```

## Paging

Paging follows the
[ADSP Service Level Objectives and On-call Policy](https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5231681788):
only P1 conditions page, 24/7. Everything else stays on email and Slack.

- An alert pages when it carries the label `page: 'true'`. Add it only for P1 conditions (service
  down); log alerts such as `ADSPLogCritical` do not page.
- `rules/availability.yaml` pages when tenant-management-api, form-service or file-service has no
  available pods for 5 minutes. Deployments scaled to zero are ignored.
- Paging is enabled per environment by `PAGERDUTY_ENABLED=true` in `params/<env>.env`; only prod
  sets it. `render-manifests.sh` then adds `alertmanager-pagerduty.yaml`, a separate
  AlertmanagerConfig, so a missing routing key drops paging only and paged alerts still go to
  email and Slack.
- Alerts go to the PagerDuty service **ADSP Production** (Events API v2 integration), whose
  escalation policy and weekly schedule decide who is paged. Resolved alerts resolve the incident.

The integration key is the `PAGERDUTY_ROUTING_KEY` secret of the GitHub Environment `Production`.
CI writes it to Secret `adsp-alerts-pagerduty` (key `routing-key`) before applying, and fails if it
is missing. Never commit the key.

## Writing rules

Add `rules/<service>.yaml` as a Template whose objects set `namespace: ${NAMESPACE}`. Only
`AlertingRule` (Loki), `PrometheusRule` and `AlertmanagerConfig` objects are accepted, and only in
the environment's namespace. Loki `AlertingRule` objects must carry the label
`loki.grafana.com/rules: 'true'`: LokiStack silently ignores rules without it, so
`render-manifests.sh` rejects them.

Labels and annotations used by routing and notifications. `render-manifests.sh` rejects an alert
missing any of the required ones, so CI fails on the pull request.

| Kind       | Name                        | Required | Value                                                           |
| ---------- | --------------------------- | -------- | --------------------------------------------------------------- |
| label      | `severity`                  | yes      | `critical`, `warning` or `info` (the values Loki accepts)       |
| label      | `service`                   | yes      | Service name matching the rules file, e.g. `form-service`       |
| label      | `namespace`                 |          | `${NAMESPACE}`, set on every rule                               |
| label      | `kubernetes_pod_name`       |          | Keep in the query's `sum by (...)` so links point at the pod    |
| label      | `kubernetes_container_name` |          | Keep in the query's `sum by (...)`                              |
| label      | `page`                      |          | `'true'` to page on-call in prod; P1 only, see [Paging](#paging) |
| annotation | `summary`                   | yes      | One line naming the problem                                     |
| annotation | `description`               | yes      | What happened, including `{{ $value }}`                         |
| annotation | `impact`                    | yes      | Who or what is affected, in plain words                         |
| annotation | `first_steps`               | yes      | Numbered first checks, one per line                             |
| annotation | `runbook_url`               | yes      | `https` link to this alert's runbook; see [Runbooks](#runbooks) |

Example:

```yaml
- alert: FormServiceErrorLogs
  expr: ...
  labels:
    severity: critical
    service: form-service
    namespace: ${NAMESPACE}
  annotations:
    summary: form-service is logging errors
    description: 'form-service logged {{ $value }} errors in the last 5 minutes.'
    impact: Users may be unable to submit forms or save drafts.
    first_steps: |
      1. Open the pod logs and read the first error after the start time.
      2. Check whether form-service restarted or was deployed in the last hour.
      3. If submissions are failing, follow Mitigate in the runbook.
    runbook_url: https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/<id>
```

Never put raw log messages or other unbounded values in labels.

## Runbooks

Runbooks live in Confluence under
[ADSPA / Runbook](https://goa-dio.atlassian.net/wiki/spaces/ADSPA/folder/5203099686/Runbook),
one page per alert, named `<AlertName> - <service>`. Copy the
[Runbook template](https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5227315672), write the page
before the rule is merged, and set the rule's `runbook_url` to it. Each page covers:

- **Meaning**: what the alert detects and why it matters.
- **Impact**: who or what is affected, and how badly.
- **Diagnose**: numbered checks, with the console pages or commands to use.
- **Mitigate**: the fix for each likely cause, including rollback.
- **Escalate**: when and to whom, if it is not mitigated in time.
- **Known false positives**: and how to tell them apart.
- **Owner** and date last reviewed.

## Slack webhooks

Each environment's channel (`#adsp-alerts-dev`, `#adsp-alerts-uat`, `#adsp-alerts-prod`) has its own
Slack incoming webhook; the webhook, not the `channel` field, decides where messages go. Store the
URL as the `SLACK_WEBHOOK_URL` secret of the GitHub Environment `Dev`, `Staging` or `Production`.
CI writes it to Secret `adsp-alerts-slack` (key `webhook-url`) before applying the configuration.
Never commit webhook URLs.

If that Secret is missing the operator drops the whole AlertmanagerConfig, email included, so CI
fails rather than applying without it.

## Deployment

The **Monitoring configuration** workflow (`.github/workflows/monitoring.yml`):

1. On pull requests, renders every environment without deploying.
2. On merge to `main`, applies changed environments: dev, then uat after `Staging-gate` approval.
3. Prod is applied only by running the workflow manually on `main` and selecting `prod`.
   A manual run also re-applies dev or uat.

Each run does these steps. Changes to this README alone do not deploy.

1. Do a server-side dry-run with the example settings. The log shows the full output.
2. Read the [Keycloak alert settings](#keycloak-alert-settings), render, and do a server-side dry-run.
3. Update the Slack Secret, and the PagerDuty Secret where paging is enabled.
4. Apply.

Render locally with the example settings (requires `oc`, `jq` and Node.js):

```sh
node .openshift/monitoring/alert-settings.js /tmp/alert-settings.env < .openshift/monitoring/tests/alert-settings.json
.openshift/monitoring/render-manifests.sh dev /tmp/alert-settings.env
```

### Find the cause of a failed apply

If step 1 fails, the log has the full error. If step 2 or 4 fails, the log has only a short error, because the full one
can contain private settings. Run the dry-run on your computer to see it:

```sh
oc get configmap access-service-alert-settings -n adsp-<env> -o json |
  node .openshift/monitoring/alert-settings.js /tmp/alert-settings.env
.openshift/monitoring/render-manifests.sh <env> /tmp/alert-settings.env > /tmp/monitoring.json
oc apply -n adsp-<env> --dry-run=server --validate=strict -f /tmp/monitoring.json
```

Then delete the two files in `/tmp`. Do not copy the error to an issue or a pull request.

## Verification and rollback

A successful apply does not prove delivery. After the first deployment to an environment:

1. `oc get alertmanagerconfig -n adsp-<env>` lists `alertmanager-adsp-<env>`.
2. Trigger a rule from a short-lived test pod and confirm the email and Slack message arrive with
   working links, then a `[RESOLVED]` notification once it clears.
3. If nothing arrives, check that the Loki ruler loaded the rule (its `AlertingRule` has the
   `loki.grafana.com/rules` label), that user workload monitoring routes to its Alertmanager and
   that the alert carries the `namespace` label; alerts without it are not matched.

Roll back with a reviewed revert merged to `main`. Removing a file does not delete its cluster
resource; delete that resource explicitly.
