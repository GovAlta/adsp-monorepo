import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const applyScript = resolve(scriptDir, 'apply-dashboards.sh');
const repoDashboardsDir = resolve(scriptDir, '../../.openshift/observability/dashboards');

function runValidate(dir) {
  const args = [applyScript, '--validate'];
  if (dir !== undefined) {
    args.push(dir);
  }
  return spawnSync('bash', args, {
    encoding: 'utf8',
    env: {
      ...process.env,
      KUBECONFIG: join(tmpdir(), 'nonexistent-kubeconfig-for-validate-test'),
    },
  });
}

function validDashboard(overrides = {}) {
  return {
    id: null,
    uid: 'sample-dashboard',
    title: 'Sample Dashboard',
    panels: [
      {
        id: 1,
        type: 'stat',
        title: 'Requests',
        targets: [
          {
            refId: 'A',
            expr: 'sum(rate(http_server_request_count_total{service_name=~"${service:pipe}"}[5m]))',
          },
        ],
      },
    ],
    ...overrides,
  };
}

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'adsp-dashboards-test-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('validates committed dashboards in .openshift/observability/dashboards', () => {
  const res = runValidate(repoDashboardsDir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /adsp-service-telemetry\.json/);
});

test('fails when directory contains invalid JSON', () => {
  withTempDir((dir) => {
    writeFileSync(join(dir, 'sample-dashboard.json'), '{not-json', 'utf8');
    const res = runValidate(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /invalid JSON/);
  });
});

test('fails when filename does not match dashboard uid', () => {
  withTempDir((dir) => {
    writeFileSync(join(dir, 'wrong-name.json'), JSON.stringify(validDashboard()), 'utf8');
    const res = runValidate(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /filename does not match uid/);
  });
});

test('fails when id is not null', () => {
  withTempDir((dir) => {
    writeFileSync(join(dir, 'sample-dashboard.json'), JSON.stringify(validDashboard({ id: 42 })), 'utf8');
    const res = runValidate(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /id must be null/);
  });
});

test('fails when version key is present', () => {
  withTempDir((dir) => {
    writeFileSync(join(dir, 'sample-dashboard.json'), JSON.stringify(validDashboard({ version: 3 })), 'utf8');
    const res = runValidate(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /remove the version key/);
  });
});

test('fails when a variable uses :regex interpolation', () => {
  withTempDir((dir) => {
    const bad = validDashboard({
      panels: [
        {
          id: 1,
          type: 'stat',
          title: 'Requests',
          targets: [{ refId: 'A', expr: 'up{service_name=~"${service:regex}"}' }],
        },
      ],
    });
    writeFileSync(join(dir, 'sample-dashboard.json'), JSON.stringify(bad), 'utf8');
    const res = runValidate(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /:pipe instead of :regex/);
  });
});

test('fails when non-JSON file is present', () => {
  withTempDir((dir) => {
    writeFileSync(join(dir, 'sample-dashboard.json'), JSON.stringify(validDashboard()), 'utf8');
    writeFileSync(join(dir, 'notes.txt'), 'not a dashboard', 'utf8');
    const res = runValidate(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /unexpected non-JSON entry/);
  });
});

test('fails when duplicate title is present', () => {
  withTempDir((dir) => {
    writeFileSync(join(dir, 'sample-dashboard.json'), JSON.stringify(validDashboard()), 'utf8');
    writeFileSync(
      join(dir, 'second-dashboard.json'),
      JSON.stringify(validDashboard({ uid: 'second-dashboard', title: 'Sample Dashboard' })),
      'utf8'
    );
    const res = runValidate(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /duplicate title/);
  });
});

test('aborts on oc get failure without falling through to oc create', () => {
  const res = spawnSync('bash', [applyScript, '--dry-run', 'adsp-dev', 'grafana-dashboards', repoDashboardsDir], {
    encoding: 'utf8',
    env: {
      ...process.env,
      KUBECONFIG: join(tmpdir(), 'nonexistent-kubeconfig-for-apply-test'),
    },
  });
  assert.notEqual(res.status, 0);
  assert.doesNotMatch(res.stdout, /created/);
});
