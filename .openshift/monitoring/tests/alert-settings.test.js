const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { toParameters } = require('../alert-settings');

const example = require('./alert-settings.json').data;
const withSetting = (key, value) => ({ ...example, [key]: value });
const parameter = (key, value) => toParameters(withSetting(key, value)).parameters[key];

function errorFor(data) {
  try {
    toParameters(data);
  } catch (error) {
    return error.message;
  }
  return assert.fail('The settings must be rejected');
}

test('an address list becomes one pattern that matches only the full addresses', () => {
  const value = parameter('EXCLUDED_IPS', '192.0.2.10, 2001:db8::10');
  assert.equal(value, '(192[.]0[.]2[.]10|2001:db8::10)');
});

test('client IDs keep their characters, and a dot matches only a dot', () => {
  assert.equal(parameter('APPROVED_CREATORS', 'urn:ads:robot_1/a-b,my.app'), '(urn:ads:robot_1/a-b|my[.]app)');
});

test('an empty list matches nothing, also not an empty text, so the alert keeps all events', () => {
  for (const key of ['EXCLUDED_IPS', 'APPROVED_CREATORS', 'NOISY_REFRESH_CLIENTS']) {
    for (const empty of ['', '  ', ',', ' , ']) {
      const pattern = new RegExp(`^(?:${parameter(key, empty)})$`);
      for (const text of ['', 'app', '192.0.2.10', '\n']) assert.doesNotMatch(text, pattern, `${key}: '${empty}'`);
      assert.notEqual(parameter(key, empty), '');
    }
  }
});

test('a threshold and a severity stay as they are', () => {
  assert.equal(parameter('MANY_FAILURES_PER_IP', ' 120 '), '120');
  assert.equal(parameter('NEW_ACCOUNT_MAX_AGE_HOURS', '24'), '24');
  assert.equal(parameter('MANY_FAILURES_SEVERITY', 'warning'), 'warning');
});

test('a missing key is named, also when its name has a typing error', () => {
  const { MANY_FAILURES_TOTAL: _, ...missing } = example;
  assert.match(errorFor(missing), /MANY_FAILURES_TOTAL/);
  const { EXCLUDED_IPS, ...others } = example;
  assert.match(errorFor({ ...others, EXCLUDED_IP: EXCLUDED_IPS }), /EXCLUDED_IPS is missing/);
  assert.match(errorFor(undefined), /EXCLUDED_IPS/);
});

// `oc create configmap --from-env-file` makes a key from each line without `=`, for example from a list on two lines.
test('an unknown key stops the command, and its name does not show', () => {
  const message = errorFor({ ...example, 'private-app': '', '192.0.2.77': '', CORE: '' });
  assert.match(message, /3 keys that are not known settings/);
  assert.doesNotMatch(message, /private-app|192\.0\.2|CORE/);
});

for (const [key, values, reason] of [
  [
    'EXCLUDED_IPS',
    ['192.0.2.0/24', 'example.com', '192.0.2.10 192.0.2.11', '192.0.2.10,999.0.0.1'],
    /single addresses/,
  ],
  ['APPROVED_CREATORS', ['robot one', 'robot|admin', 'robot`', 'robot.*', 'robot,admin$'], /client ID/],
  ['NOISY_REFRESH_CLIENTS', ['noisy(app)', 'noisy"app'], /client ID/],
  ['MANY_CLIENTS_SEVERITY', ['critical', 'Warning', ''], /info or warning/],
  ['MANY_FAILURES_PER_IP', ['0', '-1', '5.5', 'abc', '', '1e3', '007'], /whole number/],
  ['NEW_ACCOUNT_MAX_AGE_HOURS', ['25', '0'], /24/],
]) {
  test(`${key} rejects a wrong value, names the key and never shows the value`, () => {
    for (const value of values) {
      const message = errorFor(withSetting(key, value));
      assert.match(message, new RegExp(`\\b${key}\\b`), value);
      assert.match(message, reason, value);
      if (value.length > 2) assert.ok(!message.includes(value), `The message contains '${value}'`);
    }
  });
}

test('all errors are shown together', () => {
  const message = errorFor({ ...withSetting('EXCLUDED_IPS', '192.0.2.0/24'), MANY_FAILURES_TOTAL: 'abc' });
  assert.match(message, /EXCLUDED_IPS[\s\S]*MANY_FAILURES_TOTAL|MANY_FAILURES_TOTAL[\s\S]*EXCLUDED_IPS/);
});

function run(t, input, env = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'alert-settings-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const output = join(directory, 'alert-settings.env');
  const result = spawnSync(process.execPath, [join(__dirname, '..', 'alert-settings.js'), output], {
    input,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '', ...env },
  });
  return { ...result, read: () => readFileSync(output, 'utf8') };
}

test('the command writes one line for each parameter and prints nothing', (t) => {
  const result = run(t, JSON.stringify({ data: example }));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout + result.stderr, '');
  const lines = result.read().trim().split('\n');
  assert.equal(lines.length, 17);
  assert.ok(lines.includes('NOISY_REFRESH_CLIENTS=(noisy-app)'));
});

test('in GitHub Actions the command masks each list item and each list, and prints nothing else', (t) => {
  const result = run(t, JSON.stringify({ data: example }), { GITHUB_ACTIONS: 'true' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    result.stdout.trim().split('\n').sort(),
    [
      '::add-mask::(192[.]0[.]2[.]10|2001:db8::10)',
      '::add-mask::(approved-robot|urn:example:robot)',
      '::add-mask::(noisy-app)',
      '::add-mask::192.0.2.10',
      '::add-mask::2001:db8::10',
      '::add-mask::approved-robot',
      '::add-mask::noisy-app',
      '::add-mask::urn:example:robot',
    ].sort(),
  );
});

test('the command stops without a file or a value in its output when a setting is wrong', (t) => {
  const result = run(t, JSON.stringify({ data: withSetting('EXCLUDED_IPS', '192.0.2.0/24') }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /EXCLUDED_IPS/);
  assert.doesNotMatch(result.stdout + result.stderr, /192\.0\.2/);
  assert.throws(result.read, { code: 'ENOENT' });
});

test('the command stops when the input is not a ConfigMap', (t) => {
  for (const input of ['', 'not json', '{}', 'null']) assert.notEqual(run(t, input).status, 0, `input '${input}'`);
});
