import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const stack = fileURLToPath(new URL('../../.openshift/observability/', import.meta.url));

function render(t, service) {
  const root = mkdtempSync(join(tmpdir(), 'grafana-links-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'observability');
  const environment = join(root, 'environments', 'dev');
  mkdirSync(directory);
  mkdirSync(environment, { recursive: true });
  for (const name of ['render-stack.sh', 'observability-stack.yml']) {
    copyFileSync(join(stack, name), join(directory, name));
  }
  const params = ['TENANT_GRAFANA_ROOT_URL=https://tenant.example.test'];
  if (service) params.push(`GRAFANA_LOKI_SERVICE=${service}`);
  writeFileSync(join(environment, 'observability-stack.env'), params.join('\n') + '\n');
  const result = spawnSync('bash', [join(directory, 'render-stack.sh'), 'dev'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const { items } = JSON.parse(result.stdout);
  const config = items.find((item) => item.metadata.name === 'grafana-datasources').data;
  const grafana = items.find((item) => item.kind === 'Deployment' && item.metadata.name === 'grafana');
  const token = grafana.spec.template.spec.containers[0].env.find((entry) => entry.name === 'CLUSTER_LOKI_TOKEN');
  const logAccess = items.filter((item) => item.metadata.name.startsWith('grafana-logs'));
  const tenant = items.filter((item) => item.metadata.name.startsWith('tenant-grafana'));
  assert.doesNotMatch(JSON.stringify(tenant), /CLUSTER_LOKI|application-logs|grafana-logs|exemplarTraceIdDestinations/);
  return { config, token, logAccess };
}

test('without log approval the link uses the OpenShift session and no Grafana log reader', (t) => {
  const { config, token, logAccess } = render(t);
  assert.deepEqual(logAccess, []);
  assert.equal(token, undefined);
  assert.equal(config['application-logs.yaml'], undefined);
  assert.doesNotMatch(config['tempo.yaml'], /datasourceUid: application-logs/);
  const [, link] = config['tempo.yaml'].match(/url: '(https:[^']+\/monitoring\/logs\?[^']+)'/);
  const url = new URL(link);
  assert.equal(url.searchParams.get('tenant'), 'application');
  assert.equal(url.searchParams.get('q'), '{kubernetes_namespace_name="adsp-dev"} |= "$$traceID"');
  assert.equal(url.searchParams.get('start'), '$$__from');
  assert.equal(url.searchParams.get('end'), '$$__to');
});

test('a span links to the raw cumulative request count even when the five-minute rate is zero', (t) => {
  const { config } = render(t);
  assert.match(config['tempo.yaml'], /key: service\.name\s+value: service_name/);
  assert.match(config['tempo.yaml'], /http_server_request_duration_milliseconds_bucket\{\$\$__tags\}/);
  assert.match(config['tempo.yaml'], /rate\(http_server_request_count_total\{\$\$__tags\}\[5m\]\)/);
  assert.match(config['tempo.yaml'], /max without \(instance\) \(http_server_request_count_total\{\$\$__tags\}\)/);
});

test('latency panels use the histogram datasource that routes trace_id exemplars to Tempo', (t) => {
  const { config } = render(t);
  const prometheus = config['prometheus.yaml'];
  const [, metricsUid] = prometheus.match(/uid: ([\w-]+)/);
  const [, tempoUid] = config['tempo.yaml'].match(/uid: ([\w-]+)/);
  const [, destination] = prometheus.match(/exemplarTraceIdDestinations:\s+- name: trace_id\s+datasourceUid: ([\w-]+)/);
  assert.equal(destination, tempoUid);
  for (const name of ['adsp-service-overview', 'configuration-service-performance']) {
    const dashboard = JSON.parse(readFileSync(join(stack, 'dashboards', `${name}.json`), 'utf8'));
    const targets = dashboard.panels.filter((panel) => panel.type === 'timeseries').flatMap((panel) => panel.targets);
    assert.ok(
      targets.some(
        (target) =>
          target.exemplar &&
          target.datasource.uid === metricsUid &&
          target.expr.includes('http_server_request_duration_milliseconds_bucket{'),
      ),
      `${name} needs an exemplar-enabled query on raw HTTP duration buckets`,
    );
  }
});

test('approved Loki uses only its own namespace-scoped application log reader', (t) => {
  const { config, token, logAccess } = render(t, 'logging-loki-gateway-http');
  const account = logAccess.find((item) => item.kind === 'ServiceAccount');
  const binding = logAccess.find((item) => item.kind === 'RoleBinding');
  const secret = logAccess.find((item) => item.kind === 'Secret');
  assert.equal(binding.roleRef.name, 'cluster-logging-application-view');
  assert.equal(binding.metadata.namespace, 'adsp-dev');
  assert.deepEqual(binding.subjects, [{ kind: 'ServiceAccount', name: account.metadata.name, namespace: 'adsp-dev' }]);
  assert.equal(secret.metadata.annotations['kubernetes.io/service-account.name'], account.metadata.name);
  assert.equal(token.valueFrom.secretKeyRef.name, secret.metadata.name);
  assert.match(config['application-logs.yaml'], /Bearer \$CLUSTER_LOKI_TOKEN/);
  assert.match(config['tempo.yaml'], /datasourceUid: application-logs/);
});

test('Related logs filters by trace before unwrapping OpenShift messages and preserves unwrapped lines', (t) => {
  const { config } = render(t, 'logging-loki-gateway-http');
  const [, query] = config['tempo.yaml'].match(/tracesToLogsV2:([\s\S]*?)tracesToMetrics:/);
  assert.match(query, /\{kubernetes_namespace_name="adsp-dev"\} \|= "\$\$\{__span\.traceId\}"\s+\| line_format/);
  assert.ok(query.includes('{{with fromJson (__line__)}}{{if and .kubernetes .message}}{{.message}}'));
  assert.ok(query.includes('{{else}}{{__line__}}{{end}}{{else}}{{__line__}}{{end}}'));
});
