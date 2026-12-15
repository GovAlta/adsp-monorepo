const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { test } = require('node:test');
const { join } = require('node:path');
const { assertApplicationPipeline, evaluateFixture, testStructuredLogs } = require('./log-alert-fixtures');

// These tests exercise the expressions in the deployable rule; they are local JavaScript fixture
// checks and do not prove Loki RE2 parsing, LogQL execution, Ruler evaluation or notification.
const rulePath = join(__dirname, '..', 'rules', 'tenant-management-api.yaml');
const proposalPath = join(__dirname, '..', 'proposals', 'tenant-management-api.yaml');
const template = readFileSync(rulePath, 'utf8').replaceAll('\r\n', '\n');

function getRuleBlock(alertName) {
  const startMarker = `            - alert: ${alertName}\n`;
  const start = template.indexOf(startMarker);
  assert.notEqual(start, -1, `${alertName} must exist in ${rulePath}`);

  const nextRule = template.indexOf('\n            - alert:', start + startMarker.length);
  return template.slice(start, nextRule === -1 ? template.length : nextRule);
}

function getExpression(alertName) {
  const block = getRuleBlock(alertName);
  const match = block.match(/\n              expr: \|\n([\s\S]*?)\n              for:/);
  assert.ok(match, `${alertName} must have a literal expression block`);
  return match[1];
}

// LogQL uses Go RE2's POSIX character class. JavaScript's equivalent is used only for local
// fixture matching; passing these checks does not validate the expression in Loki.
function toRegex(pattern) {
  return new RegExp(pattern.replaceAll('[[:space:]]', '\\s'));
}

function getLineFilter(alertName) {
  const expression = getExpression(alertName);
  const include = expression.match(/\|~ `([^`]+)`/);
  assert.ok(include, `${alertName} must have a backtick-delimited line-filter regex`);
  const exclude = expression.match(/!~ `([^`]+)`/);

  return {
    test: (message) => toRegex(include[1]).test(message) && !(exclude && toRegex(exclude[1]).test(message)),
  };
}

const errorFilter = getLineFilter('ADSPLogError');
const criticalFilter = getLineFilter('ADSPLogCritical');

testStructuredLogs(errorFilter, criticalFilter);

const fixtures = [
  ['structured tenant not found', { message: JSON.stringify({ level: 'error', message: "Failed to get tenant with error: Tenant with ID 'abc' could not be found." }) }, false, false],
  ['structured core issuer rejection', { message: JSON.stringify({ level: 'error', message: 'Cannot find tenant associated with iss: https://access.alberta.ca/auth/realms/core' }) }, false, false],
  ['structured operational failure with excluded metadata', { message: JSON.stringify({ level: 'error', message: 'Database unavailable.', detail: 'Failed to get tenants with error: tenant-service-admin role needed!' }) }, true, false],
  ['plain Error', { message: 'error: Failed to provision tenant.' }, true, false],
  ['ANSI Error', { message: '\u001b[31merror\u001b[39m: Failed to connect to a dependency.' }, true, false],
  ['plain Critical', { message: 'critical: Tenant resolution unavailable.' }, false, true],
  ['plain Alert', { message: 'alert: Tenant lifecycle processing unavailable.' }, false, true],
  ['ANSI Critical', { message: '\u001b[91mcritical\u001b[0m: Tenant resolution unavailable.' }, false, true],
  ['ANSI Alert', { message: '\u001b[35malert\u001b[39m: Tenant lifecycle processing unavailable.' }, false, true],
  ['Info false positive', { message: 'info: Provisioned tenant successfully.' }, false, false],
  ['Debug false positive', { message: 'debug: Validating tenant name.' }, false, false],
  ['Warning false positive', { message: 'warn: Unexpected error encountered in handler (status: 500).' }, false, false],
  ['Info containing error text', { message: 'info: Recorded provisioning_error event.' }, false, false],
  ['Info containing critical prefix text', { message: 'info: Observed critical: dependency state.' }, false, false],
  ['Warning containing alert prefix text', { message: 'warn: Ignoring alert: test notification.' }, false, false],
  ['not-found tenant lookup (404)', { message: "\u001b[31merror\u001b[39m: Failed to get tenant with error: Tenant with ID '61f2e3a8c9b1d2e3f4a5b6c7' could not be found. {\"context\":\"TenantRouter\"}" }, false, false],
  ['anonymous query without criteria (401)', { message: '\u001b[31merror\u001b[39m: Failed to get tenants with error: Request must include realm id or name criteria. {"context":"TenantRouter"}' }, false, false],
  ['legacy anonymous query without name (401)', { message: 'error: Failed to get tenants with error: Request must include name criteria. {"context":"TenantRouter"}' }, false, false],
  ['missing tenant-service-admin role (401)', { message: 'error: Failed to get tenants with error: tenant-service-admin role needed! {"context":"TenantRouter"}' }, false, false],
  ['duplicate tenant name (400)', { message: 'error: Error creating new tenant Value not valid for Tenant name: This tenant name has already been used. Please enter a different tenant name. {"context":"TenantRouter"}' }, false, false],
  ['core token rejected by the tenant key provider', { message: 'error: Error encountered verifying token signature. Error: Cannot find tenant associated with iss: https://access.alberta.ca/auth/realms/core {"service":"tenant-management-api"}' }, false, false],
  ['unknown tenant realm issuer stays alerting', { message: 'error: Error encountered verifying token signature. Error: Cannot find tenant associated with iss: https://access.alberta.ca/auth/realms/core-archive {"service":"tenant-management-api"}' }, true, false],
  ['tenant lookup dependency failure stays alerting', { message: 'error: Failed to get tenant with error: connection refused. {"context":"TenantRouter"}' }, true, false],
  ['client secret rotation failure stays alerting', { message: '\u001b[31merror\u001b[39m: Failed to process realm core: Error: Network response was not OK. {"context":"ClientSecretRotationNotifyJob"}' }, true, false],
  ['excluded text after Critical prefix still alerts Critical', { message: "critical: Failed to get tenant with error: Tenant with ID 'abc' could not be found." }, false, true],
  ['collector/application disagreement', { level: 'error', message: 'info: Tenant lookup completed.' }, false, false],
  ['unexpected leading text', { message: '2026-11-25 error: Realm operation failed.' }, false, false],
  ['different ANSI sequence', { message: '\u001b[1;31merror\u001b[0m: Realm operation failed.' }, true, false],
  ['missing message', { level: 'error' }, false, false],
  ['empty message', { message: '' }, false, false],
  ['null message', { message: null }, false, false],
  ['numeric message', { message: 123 }, false, false],
  ['object message', { message: { level: 'error' } }, false, false],
];

for (const [name, value, error, critical] of fixtures) {
  test(`Tenant Management API: ${name}`, () => {
    const serialized = JSON.stringify(value);
    assert.equal(evaluateFixture(serialized, errorFilter).matches, error, 'Error match');
    assert.equal(evaluateFixture(serialized, criticalFilter).matches, critical, 'Critical match');
  });
}

test('Tenant Management API: malformed JSON is rejected before severity matching', () => {
  assert.deepEqual(evaluateFixture('{"message":', errorFilter), { jsonError: true, matches: false });
  assert.deepEqual(evaluateFixture('{"message":', criticalFilter), { jsonError: true, matches: false });
});

test('Tenant Management API: expressions preserve the reviewed pipeline, aggregation and timing', () => {
  for (const alertName of ['ADSPLogCritical', 'ADSPLogError']) {
    const expression = getExpression(alertName);
    assert.match(expression, /sum by \(kubernetes_pod_name, kubernetes_container_name\)/);
    assert.match(expression, /kubernetes_namespace_name="\$\{NAMESPACE\}"/);
    assert.match(expression, /kubernetes_container_name="tenant-management-api"/);
    assertApplicationPipeline(expression);
    assert.match(expression, /\) > 0/);
  }

  assert.match(getExpression('ADSPLogCritical'), /\[1m\]/);
  assert.match(getExpression('ADSPLogError'), /\[3m\]/);
  assert.match(getRuleBlock('ADSPLogCritical'), /\n              for: 0s\n/);
  assert.match(getRuleBlock('ADSPLogError'), /\n              for: 30s\n/);
});

test('Tenant Management API: namespace substitution covers DEV, UAT and PROD', () => {
  for (const namespace of ['adsp-dev', 'adsp-uat', 'adsp-prod']) {
    const rendered = template.replaceAll('${NAMESPACE}', namespace);
    assert.match(rendered, new RegExp(`namespace: ${namespace}`));
    assert.match(rendered, new RegExp(`kubernetes_namespace_name="${namespace}"`));
    assert.doesNotMatch(rendered, /\$\{NAMESPACE\}/);
  }
});

test('Tenant Management API: deployable rule preserves routing labels and actionable annotations', () => {
  const critical = getRuleBlock('ADSPLogCritical');
  const error = getRuleBlock('ADSPLogError');

  assert.match(template, /metadata:\n  name: tenant-management-api-log-alerts/);
  assert.match(template, /loki\.grafana\.com\/rules: 'true'/);
  assert.match(template, /- name: tenant-management-api-log-alerts\n          interval: 30s/);
  assert.match(template, /tenantID: application/);
  assert.match(critical, /service: tenant-management-api/);
  assert.match(critical, /namespace: \$\{NAMESPACE\}/);
  assert.match(critical, /severity: critical/);
  assert.match(error, /service: tenant-management-api/);
  assert.match(error, /namespace: \$\{NAMESPACE\}/);
  assert.match(error, /severity: warning/);

  for (const block of [critical, error]) {
    for (const annotation of ['summary', 'description', 'impact', 'first_steps', 'runbook_url']) {
      assert.match(block, new RegExp(`\\n                ${annotation}:`));
    }
  }
});

test('Tenant Management API: rule is deployable and no proposal copy exists', () => {
  assert.match(rulePath, /[\\/]rules[\\/]tenant-management-api\.yaml$/);
  assert.equal(existsSync(proposalPath), false);

  const runbookUrls = [...template.matchAll(/^\s+runbook_url:\s+(\S+)$/gm)].map((match) => match[1]);
  assert.deepEqual(runbookUrls, [
    'https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5234754912',
    'https://goa-dio.atlassian.net/wiki/spaces/ADSPA/pages/5234492384',
  ]);
});
