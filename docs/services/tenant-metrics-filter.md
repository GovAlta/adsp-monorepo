---
layout: page
title: Tenant metrics filter
parent: Services
---

# Tenant metrics filter

The tenant metrics filter is tenant Grafana's only data source. It lets each user query only the usage metrics of the tenants they may view, and nothing else in Prometheus. Tenant applications and users don't call it directly; tenant Grafana does, for every chart, variable and label lookup.

## How it works

For each Prometheus API request from tenant Grafana, the filter:

1. Takes the Grafana user from `X-Grafana-User`, which Grafana sends to its data source. A request without one is refused.
2. Reads the user's grants from the [tenant metrics gateway](tenant-metrics-gateway.md)'s Redis and ignores expired ones. A user without a grant is refused. Grants are read on every request, so a grant the gateway removes stops working at once.
3. Checks the metrics. Each query and `match[]` selector is parsed by Prometheus itself (`/api/v1/parse_query`), and every selector must name approved metrics: exactly, or as a list of names such as `{__name__=~"adsp_file_(uploads_total|downloads_total)"}`, which the tenant dashboards' variables use. Selectors without a metric name, or with any other name pattern such as `{__name__=~"adsp_.*"}`, are refused. Label name and value lookups without a selector are limited to the approved metrics.
4. Passes the checked parameters to a `prom-label-proxy` sidecar with one `X-Adsp-Tenant` header per granted tenant. Of the caller's headers only `Accept`, `Accept-Encoding` and `User-Agent` go on, so an `X-Adsp-Tenant`, `Authorization` or cookie the caller sent never reaches it. The sidecar forces `adsp_tenant_id` onto every query, series and label lookup, and refuses a query that names another tenant rather than rewriting it.

So a query for a tenant without a grant returns an error or nothing, and choosing "All" in a tenant variable returns only granted tenants.

| Prometheus API                                                   | Available                                         |
| :--------------------------------------------------------------- | :------------------------------------------------ |
| `/api/v1/status/buildinfo`                                       | Yes, for Grafana's data source check              |
| `/api/v1/query`, `/api/v1/query_range`                           | Yes, for approved metrics                         |
| `/api/v1/series`                                                 | Yes, with `match[]` selectors of approved metrics |
| `/api/v1/labels`, `/api/v1/label/<name>/values`                  | Yes, limited to approved metrics                  |
| Anything else (metadata, exemplars, rules, alerts, targets, ...) | No, 403                                           |

Parameters come from the query string and, on POST, from an `application/x-www-form-urlencoded` body, as Prometheus reads them. A GET with a body gets a 400 and a POST with another kind of body a 415, because Prometheus would read those differently from the filter.

Errors use the Prometheus API format, `{"status":"error","errorType":"forbidden","error":"..."}`.

## Approved metrics

By default tenants may query, in their Prometheus form:

- the tenant usage metrics that services record (see each service's usage metrics): `adsp_event_*`, `adsp_file_*`, `adsp_form_*`, `adsp_notification_*`, `adsp_pdf_*` and `adsp_feedback_*` counters, gauges and histogram series;
- the SDK's HTTP request metrics (`http_server_request_count_total`, `http_server_request_errors_total` and the `http_server_request_duration_milliseconds` histogram), so tenants can see how their own calls to platform APIs are doing;
- `adsp_tenant_info`, the tenant names, so dashboards show names instead of IDs.

Other platform metrics, such as benchmark, cache and job metrics, aren't approved even though many carry `adsp_tenant_id`. Set `APPROVED_METRICS` to replace the list.

## Configuration

| Setting                                      | Description                                                                        |
| :------------------------------------------- | :--------------------------------------------------------------------------------- |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | The tenant metrics gateway's Redis. Default host `tenant-metrics-gateway-redis`.   |
| `PROM_LABEL_PROXY_URL`                       | The sidecar. Default `http://127.0.0.1:8081`.                                      |
| `PROMETHEUS_URL`                             | Prometheus, only to parse queries. Default `http://prometheus:9090`.               |
| `APPROVED_METRICS`                           | Comma separated metric names tenants may query, instead of the built-in list.      |
| `GRAFANA_TOKEN`                              | Optional. When set, requests must send the same value in `X-Tenant-Metrics-Token`. |

The sidecar is `prom-label-proxy` with `-label=adsp_tenant_id`, `-header-name=X-Adsp-Tenant`, `-enable-label-apis`, `-error-on-replace` and only `/api/v1/status/buildinfo` passed through, listening on localhost only. Its upstream is the observability stack's Thanos querier (`http://thanos-query:10902`), so tenants see the same history as platform Grafana: the last 7 days from Prometheus and older data from object storage.

## Network access

The filter trusts `X-Grafana-User`, so only tenant Grafana may call it: apply `.openshift/network/tenant-metrics-filter.yml` in each environment. It has no Route. Its pods are labelled `app: tenant-metrics-filter`, which the observability stack's network policies allow on the Thanos querier's port 10902 and on Prometheus port 9090 (for parsing queries). The gateway's Redis network policy must also let the filter in.

Tenant Grafana's data source points at the filter's service (`http://tenant-metrics-filter:3354`), with Grafana's data proxy sending the user header (`send_user_header`), and the token header when `GRAFANA_TOKEN` is set.
