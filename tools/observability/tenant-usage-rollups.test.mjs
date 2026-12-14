import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { RULE_FILE_KEY, TEMPLATE_PATH, embedRules, renderRules, rollupGroups } from './tenant-usage-rollups.mjs';

test('the template holds the generated rollup rules', () => {
  const template = readFileSync(TEMPLATE_PATH, 'utf8');
  assert.equal(
    embedRules(template),
    template,
    `${RULE_FILE_KEY} is out of date; run node tools/observability/tenant-usage-rollups.mjs --write`,
  );
});

test('embedding replaces the existing block instead of appending to it', () => {
  const template = ['    data:', `      ${RULE_FILE_KEY}: |`, '        stale: rule', '', '  - kind: Next', ''].join(
    '\n',
  );
  const embedded = embedRules(template, 'groups: []\n');
  assert.equal(
    embedded,
    ['    data:', `      ${RULE_FILE_KEY}: |`, '        groups: []', '', '  - kind: Next', ''].join('\n'),
  );
  assert.equal(embedRules(embedded, 'groups: []\n'), embedded);
  assert.match(embedRules(template.replaceAll('\n', '\r\n'), 'groups: []\n'), /\r\n {8}groups: \[\]\r\n/);
});

test('every rollup is recorded once per period', () => {
  const names = rollupGroups().flatMap(({ rules }) => rules.map(({ record }) => record));
  assert.equal(new Set(names).size, names.length);
  assert.ok(renderRules().startsWith('groups:\n'));
});
