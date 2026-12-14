// The tenant usage dashboards are also the shared templates in tenant Grafana (CS-6054), where every query goes
// through the tenant metrics filter. These checks keep them working there as well as in the platform Grafana.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const tenantDashboardsDir = resolve(scriptDir, '../../.openshift/observability/tenant-dashboards');
const approvedFile = resolve(scriptDir, '../../apps/tenant-metrics-filter/src/filter/approved.ts');

const dashboards = readdirSync(tenantDashboardsDir)
  .filter((name) => name.endsWith('.json'))
  .map((name) => ({ name, dashboard: JSON.parse(readFileSync(join(tenantDashboardsDir, name), 'utf8')) }));
// The names in the filter's DEFAULT_APPROVED_METRICS list.
const approvedList = /DEFAULT_APPROVED_METRICS = \[([^\]]*)\]/.exec(readFileSync(approvedFile, 'utf8'))?.[1] ?? '';
const approved = new Set([...approvedList.matchAll(/'([a-zA-Z_:][a-zA-Z0-9_:]*)'/g)].map(([, name]) => name));

// Every query in a dashboard: panel targets (nested rows too) and query variables.
function queriesOf(dashboard) {
  const queries = [];
  const walk = (panels = []) => {
    for (const panel of panels) {
      for (const target of panel.targets ?? []) {
        queries.push({ where: `panel ${panel.id}`, expr: target.expr, datasource: target.datasource });
      }
      walk(panel.panels);
    }
  };
  walk(dashboard.panels);
  for (const variable of dashboard.templating?.list ?? []) {
    if (variable.type === 'query') {
      const expr = typeof variable.query === 'object' ? variable.query.query : variable.query;
      queries.push({ where: `variable ${variable.name}`, expr, datasource: variable.datasource });
    }
  }
  return queries;
}

// The names a literal name list such as adsp_file_(uploads_total|downloads_total) matches, as the filter expands it.
function expandNames(pattern) {
  let position = 0;
  const alternatives = () => {
    const names = sequence();
    while (pattern[position] === '|') {
      position++;
      names.push(...sequence());
    }
    return names;
  };
  const sequence = () => {
    let names = [''];
    while (position < pattern.length && pattern[position] !== '|' && pattern[position] !== ')') {
      let part;
      if (pattern[position] === '(') {
        position++;
        part = alternatives();
        position++;
      } else {
        const start = position;
        while (position < pattern.length && /[a-zA-Z0-9_:]/.test(pattern[position])) position++;
        part = [pattern.slice(start, position)];
      }
      names = names.flatMap((prefix) => part.map((suffix) => prefix + suffix));
    }
    return names;
  };
  return alternatives();
}

function metricNamesOf(expr) {
  const exact = [...expr.matchAll(/\b([a-zA-Z_:][a-zA-Z0-9_:]*)\s*\{/g)].map(([, name]) => name);
  const listed = [...expr.matchAll(/__name__\s*=~\s*"([^"]*)"/g)].flatMap(([, pattern]) => expandNames(pattern));
  return [...exact, ...listed];
}

test('there are tenant dashboards to check', () => {
  assert.ok(dashboards.length > 0);
  assert.ok(approved.size > 0, `no approved metric names found in ${approvedFile}`);
});

for (const { name, dashboard } of dashboards) {
  test(`${name}: the tenant variable is multi-select, with All as every tenant (.+)`, () => {
    const tenant = dashboard.templating?.list?.find((variable) => variable.name === 'tenant');
    assert.ok(tenant, 'no tenant variable');
    assert.equal(tenant.type, 'query');
    assert.equal(tenant.multi, true);
    assert.equal(tenant.includeAll, true);
    // Without it, "All" with no options sends adsp_tenant_id=~"", which prom-label-proxy refuses.
    assert.equal(tenant.allValue, '.+');
  });

  test(`${name}: the tenant variable shows tenant names, and the ID for a tenant without one`, () => {
    const tenant = dashboard.templating?.list?.find((variable) => variable.name === 'tenant');
    assert.match(tenant.query, /group_left \(adsp_tenant_name\)/);
    assert.match(tenant.query, / or on \(adsp_tenant_id\) /);
    // Grafana applies the regex to each query_result line, with named groups for the value and the text shown.
    const [, pattern] = /^\/(.*)\/$/.exec(tenant.regex);
    const regex = new RegExp(pattern);
    const named = regex.exec(
      '{adsp_tenant_id="61b246f3b81f800011c1478e", adsp_tenant_name="Platform"} 3 1765400000000',
    );
    assert.deepEqual({ ...named.groups }, { value: '61b246f3b81f800011c1478e', text: 'Platform' });
    const unnamed = regex.exec('{adsp_tenant_id="61e9adcc9423490012a9ae46"} 1 1765400000000');
    assert.deepEqual({ ...unnamed.groups }, { value: '61e9adcc9423490012a9ae46', text: undefined });
  });

  test(`${name}: queries use the datasource variable, so the dashboard works in both Grafanas`, () => {
    const datasource = dashboard.templating?.list?.find((variable) => variable.type === 'datasource');
    assert.equal(datasource?.name, 'datasource');
    assert.equal(datasource?.query, 'prometheus');
    for (const { where, datasource: used } of queriesOf(dashboard)) {
      assert.deepEqual(used, { type: 'prometheus', uid: '${datasource}' }, where);
    }
  });

  test(`${name}: metric name regexes are literal lists of names, which the filter allows`, () => {
    for (const { where, expr } of queriesOf(dashboard)) {
      for (const [, pattern] of expr.matchAll(/__name__\s*=~\s*"([^"]*)"/g)) {
        assert.match(pattern, /^[a-zA-Z0-9_:()|]+$/, `${where}: ${pattern}`);
      }
    }
  });

  test(`${name}: every metric is one the tenant metrics filter approves`, () => {
    for (const { where, expr } of queriesOf(dashboard)) {
      const names = metricNamesOf(expr);
      assert.ok(names.length > 0, `${where}: no metric name found in ${expr}`);
      for (const metric of names) {
        assert.ok(approved.has(metric), `${where}: ${metric} is not on the filter's approved list`);
      }
    }
  });
}
