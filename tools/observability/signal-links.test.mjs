import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  return { config, token };
}

test('without log approval Grafana needs no log token and retains service-scoped metrics links', (t) => {
  const { config, token } = render(t);
  assert.equal(token, undefined);
  assert.equal(config['application-logs.yaml'], undefined);
  assert.doesNotMatch(config['tempo.yaml'], /datasourceUid: application-logs/);
  assert.match(config['tempo.yaml'], /http_server_request_duration_milliseconds_bucket\{\$\$__tags\}/);
  assert.match(config['tempo.yaml'], /http_server_request_count_total\{\$\$__tags\}/);
});

test('approved Loki uses the namespace and literal trace variable, never the cluster metrics identity', (t) => {
  const { config, token } = render(t, 'logging-loki-gateway');
  assert.equal(token.valueFrom.secretKeyRef.name, 'grafana-logs-token');
  assert.match(config['application-logs.yaml'], /Bearer \$CLUSTER_LOKI_TOKEN/);
  assert.match(config['tempo.yaml'], /datasourceUid: application-logs/);
  assert.ok(config['tempo.yaml'].includes('{kubernetes_namespace_name="adsp-dev"} |= "$${__span.traceId}"'));
});
