// Runs apply-manifests.sh with a false `oc`, because an error of the real one contains the full objects.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { delimiter, join } = require('node:path');
const { test } = require('node:test');

function apply(t, { output, status = 0, options = ['dev', 'objects.json'] }) {
  const directory = mkdtempSync(join(tmpdir(), 'apply-manifests-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'objects.json'), '{}');
  writeFileSync(join(directory, 'output'), output);
  const script = '#!/usr/bin/env bash\necho "$*" > arguments\ncat output >&2\nexit "$STATUS"\n';
  writeFileSync(join(directory, 'oc'), script, { mode: 0o755 });
  return spawnSync(join(__dirname, '..', 'apply-manifests.sh'), options, {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${directory}${delimiter}${process.env.PATH}`, STATUS: String(status) },
  });
}

test('an error shows its reason, and not the objects', (t) => {
  const result = apply(t, {
    status: 1,
    output: [
      'alertmanagerconfig.monitoring.coreos.com/alertmanager-adsp-dev unchanged',
      'Error from server (InternalError): error when applying patch:',
      '{"metadata":{"annotations":{"kubectl.kubernetes.io/last-applied-configuration":"count(private-app) >= 7"}}}',
      'for: "objects.json": admission webhook denied the request: Invalid value: "count(private-app) >= 7"',
    ].join('\n'),
  });
  assert.equal(result.status, 1);
  const text = result.stdout + result.stderr;
  assert.match(text, /alertmanager-adsp-dev unchanged/);
  assert.match(text, /::error::.*InternalError/);
  assert.doesNotMatch(text, /private-app|>= 7|last-applied/);
});

test('an error without a reason from the server also stops the command', (t) => {
  const result = apply(t, { status: 1, output: 'error: unexpected text with private-app' });
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /::error::/);
  assert.doesNotMatch(result.stdout + result.stderr, /private-app/);
});

test('a success shows one line for each object, and no warning text', (t) => {
  const lines = [
    'alertingrule.loki.grafana.com/access-service-security-alerts configured (server dry run)',
    'prometheusrule.monitoring.coreos.com/availability created',
  ];
  const result = apply(t, { output: ['Warning: text with private-app', ...lines].join('\n') });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), lines);
  assert.equal(result.stderr, '');
});

test('the command needs an environment and a file', (t) => {
  for (const options of [[], ['test', 'objects.json'], ['dev'], ['dev', 'no-file.json']]) {
    assert.equal(apply(t, { output: '', options }).status, 2, options.join(' '));
  }
});
