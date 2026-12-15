const assert = require('node:assert/strict');
const { test } = require('node:test');

function assertApplicationPipeline(expression) {
  const stages = expression.split('\n').map((line) => line.trim());
  const start = stages.indexOf('| json app_message="message"');
  assert.deepEqual(stages.slice(start, start + 4), [
    '| json app_message="message"',
    '| __error__=""',
    '| line_format `{{with fromJson .app_message}}{{if .message}}{{.level}}: {{.message}}{{end}}{{else}}{{.app_message}}{{end}}`',
    '| __error__=""',
  ]);
}

function evaluateFixture(serialized, filter) {
  let message;
  try {
    message = JSON.parse(serialized).message;
    if (typeof message === 'string' && message.trimStart().startsWith('{')) {
      const entry = JSON.parse(message);
      message = entry.message && `${entry.level}: ${entry.message}`;
    }
  } catch {
    return { jsonError: true, matches: false };
  }
  return { jsonError: false, matches: typeof message === 'string' && filter.test(message) };
}

function testStructuredLogs(errorFilter, criticalFilter) {
  for (const [level, message, error, critical] of [
    ['error', 'Dependency unavailable.', true, false],
    ['critical', 'Service unavailable.', false, true],
    ['alert', 'Operator action required.', false, true],
    ['info', 'error: downstream reported an error.', false, false],
    ['warn', 'critical: downstream reported a failure.', false, false],
    ['debug', 'alert: retry scheduled.', false, false],
    [undefined, 'error: missing level.', false, false],
    ['error', undefined, false, false],
  ]) {
    test(`Structured application log: ${level} / ${message}`, () => {
      const entry = { detail: { level: 'critical' }, message, level, service: 'test-service' };
      const serialized = JSON.stringify({ level: error ? 'info' : 'error', message: JSON.stringify(entry) });
      assert.equal(evaluateFixture(serialized, errorFilter).matches, error, 'Error match');
      assert.equal(evaluateFixture(serialized, criticalFilter).matches, critical, 'Critical match');
    });
  }
  test('Malformed application JSON does not trigger an alert', () => {
    const serialized = JSON.stringify({ message: '{"level":"error","message":' });
    assert.equal(evaluateFixture(serialized, errorFilter).matches, false);
    assert.equal(evaluateFixture(serialized, criticalFilter).matches, false);
  });
}

module.exports = { assertApplicationPipeline, evaluateFixture, testStructuredLogs };
