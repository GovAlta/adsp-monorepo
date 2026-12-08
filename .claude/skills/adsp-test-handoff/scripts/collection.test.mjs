// Run with: node --test .claude/skills/adsp-test-handoff/scripts/collection.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCollection, emptyVariablesTable, summarizeReport } from './collection.mjs';

const SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';
const JWT = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMzQ1NiJ9.c2lnbmF0dXJlLXNpZ25hdHVyZQ';
const statusTest = (code) => [{ listen: 'test', script: { exec: [`pm.test('${code}', () => pm.response.to.have.status(${code}));`] } }];

function collection({ variable = [], item = [] } = {}) {
  return { info: { name: 'CS-0000 test', schema: SCHEMA }, variable, item };
}

test('check passes a collection that follows the conventions', () => {
  const result = checkCollection(
    collection({
      variable: [
        { key: 'base_url', value: 'https://value-service.adsp-uat.alberta.ca' },
        { key: 'tenant_password', value: '', description: 'Test user password. Get it from: your Keycloak user' },
        { key: 'tenant_token', value: '' },
      ],
      item: [
        {
          name: 'Token',
          event: [{ listen: 'test', script: { exec: ["pm.test('200', () => {}); pm.collectionVariables.set('tenant_token', 'x');"] } }],
          request: { method: 'POST', url: { raw: '{{base_url}}/auth/realms/r/protocol/openid-connect/token?p={{tenant_password}}' } },
        },
        { name: 'S1 GET /values - 200', event: statusTest(200), request: { method: 'GET', url: { raw: '{{base_url}}/values' } } },
      ],
    }),
  );
  assert.deepEqual(result, { errors: [], warnings: [] });
});

test('check reports undeclared variables, secret values, real tokens and requests without tests', () => {
  const { errors } = checkCollection(
    collection({
      variable: [{ key: 'tenant_password', value: 'hunter2' }],
      item: [{ name: 'S1', request: { method: 'GET', header: [{ key: 'Authorization', value: `Bearer ${JWT}` }], url: { raw: '{{base_url}}/x' } } }],
    }),
  );
  assert.equal(errors.length, 4);
  assert.match(errors[0], /\{\{base_url\}\} is used/);
  assert.match(errors[1], /secret variable tenant_password has a value/);
  assert.match(errors[2], /JWT-like/);
  assert.match(errors[3], /"S1" has no pm.test/);
});

test('check warns about a write without [writes] in its name unless its description says it only reads', () => {
  const { warnings } = checkCollection(
    collection({
      item: [
        { name: 'S1 POST /values', event: statusTest(200), request: { method: 'POST', url: { raw: 'https://x/values' } } },
        {
          name: 'S2 POST /values with a bad tenantId - 400',
          event: statusTest(400),
          request: { method: 'POST', url: { raw: 'https://x/values' }, description: 'Only reads: rejected with 400 before anything is stored.' },
        },
      ],
    }),
  );
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /"S1 POST \/values" is a POST without \[writes\]/);
});

test('empty-vars lists what the tester sets and skips what the collection sets itself', () => {
  const table = emptyVariablesTable(
    collection({
      variable: [
        { key: 'base_url', value: 'https://x' },
        { key: 'tenant_password', value: '', description: 'Test user password. Get it from: your Keycloak user' },
        { key: 'tenant_token', value: '' },
      ],
      item: [{ name: 'Token', event: [{ listen: 'test', script: { exec: ["pm.collectionVariables.set('tenant_token', 't');"] } }], request: {} }],
    }),
  );
  assert.equal(
    table,
    ['| Variable | What it is | Where to get it |', '|---|---|---|', '| `tenant_password` | Test user password. | your Keycloak user |'].join('\n'),
  );
});

function report(executions, environment = []) {
  return {
    collection: { info: { name: 'CS-0000 test' } },
    environment: { values: environment },
    run: { stats: { requests: { total: executions.length }, assertions: { total: 1, failed: 0 } }, timings: {}, executions },
  };
}

const execution = (overrides = {}) => ({
  item: { name: 'S1 GET /values - 200' },
  request: { method: 'GET', url: { protocol: 'https', host: ['x', 'ca'], path: ['values'], query: [{ key: 'client_secret', value: 's3cr3t-value' }] } },
  response: { code: 200, status: 'OK' },
  assertions: [{ assertion: '200' }],
  ...overrides,
});

test('summary writes a row per request and masks secret query values', () => {
  const { text, leaks, failed } = summarizeReport(report([execution()]));
  assert.deepEqual(leaks, []);
  assert.equal(failed, false);
  assert.match(text, /\| 1 \| S1 GET \/values - 200 \| GET https:\/\/x\.ca\/values\?client_secret=\*\*\* \| 200 OK \| 200 \(pass\) \| pass \|/);
});

test('summary reports a leak when a token or a secret value would be written', () => {
  const withToken = summarizeReport(report([execution({ assertions: [{ assertion: `token ${JWT}` }] })]));
  assert.deepEqual(withToken.leaks, ['a JWT-like string']);

  const withPassword = summarizeReport(
    report([execution({ item: { name: 'S1 hunter2-pass' } })], [{ key: 'tenant_password', value: 'hunter2-pass' }]),
  );
  assert.deepEqual(withPassword.leaks, ['the value of a secret variable']);
});
