#!/usr/bin/env node
// Mechanical checks for the Postman collections and newman reports the adsp-test-handoff skill produces.
//
//   node collection.mjs check <collection.json>
//   node collection.mjs empty-vars <collection.json>
//   node collection.mjs summary <newman-report.json> --out <file.md>
//
// No dependencies, so it runs the same under Claude Code, Copilot or a plain shell.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const SCHEMA_V21 = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';
const SECRET_NAME = /pass(word)?|secret|token|api_?key|credential/i;
const JWT = /eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}/;
const VAR_USE = /\{\{\s*([^{}\s]+)\s*\}\}/g;
const SCRIPT_SET = /\b(?:collectionVariables|environment|variables|globals)\.set\(\s*['"`]([^'"`]+)['"`]/g;
const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const WHERE_MARKER = /\s*Get it from:\s*/i;

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function allStrings(node, out = []) {
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) node.forEach((n) => allStrings(n, out));
  else if (node && typeof node === 'object') Object.values(node).forEach((n) => allStrings(n, out));
  return out;
}

function scriptText(events = []) {
  return events
    .map((e) => e.script?.exec)
    .flat()
    .filter(Boolean)
    .join('\n');
}

// Yields every request item with the test scripts that apply to it (its own plus its folders' and the collection's).
function* requests(items, inheritedTests = '', path = []) {
  for (const item of items ?? []) {
    const tests = inheritedTests + scriptText(item.event?.filter((e) => e.listen === 'test'));
    if (item.item) yield* requests(item.item, tests, [...path, item.name]);
    else if (item.request) yield { item, tests, path };
  }
}

function descriptionText(description) {
  return typeof description === 'string' ? description : (description?.content ?? '');
}

function urlText(url) {
  if (typeof url === 'string') return url;
  return url?.raw ?? '';
}

function scriptSetVariables(collection) {
  const names = new Set();
  const text = allStrings([collection.event, collection.item]).join('\n');
  for (const match of text.matchAll(SCRIPT_SET)) names.add(match[1]);
  return names;
}

export function checkCollection(collection) {
  const errors = [];
  const warnings = [];

  if (collection.info?.schema !== SCHEMA_V21) {
    errors.push(`info.schema is not Postman v2.1 (${SCHEMA_V21})`);
  }

  const variables = collection.variable ?? [];
  const declared = new Set(variables.map((v) => v.key));
  const setByScript = scriptSetVariables(collection);

  const used = new Set();
  for (const text of allStrings([collection.item, collection.auth, collection.event])) {
    for (const match of text.matchAll(VAR_USE)) {
      if (!match[1].startsWith('$')) used.add(match[1]);
    }
  }
  for (const name of [...used].sort()) {
    if (!declared.has(name) && !setByScript.has(name)) {
      errors.push(`{{${name}}} is used but neither declared as a collection variable nor set by a script`);
    }
  }

  for (const v of variables) {
    if (SECRET_NAME.test(v.key) && v.value) errors.push(`secret variable ${v.key} has a value; leave it empty`);
    if (!v.value && !setByScript.has(v.key) && !v.description) {
      warnings.push(`empty variable ${v.key} has no description, so the "Set before running" table cannot say what it is`);
    }
  }

  if (allStrings(collection).some((s) => JWT.test(s))) {
    errors.push('the collection contains a JWT-like string; remove any real token');
  }

  for (const { item, tests, path } of requests(collection.item, scriptText(collection.event?.filter((e) => e.listen === 'test')))) {
    const where = [...path, item.name].join(' / ');
    const method = (item.request.method ?? 'GET').toUpperCase();
    const isTokenRequest = /openid-connect\/token/.test(urlText(item.request.url));
    const onlyReads = /^\s*Only reads:/i.test(descriptionText(item.request.description));
    if (!tests.includes('pm.test(')) errors.push(`"${where}" has no pm.test, so a run cannot pass or fail it`);
    if (!READ_ONLY_METHODS.has(method) && !isTokenRequest && !onlyReads && !item.name.includes('[writes]')) {
      warnings.push(`"${where}" is a ${method} without [writes] in its name; add it, or start its description with "Only reads:"`);
    }
  }

  return { errors, warnings };
}

function cell(text) {
  return String(text ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

export function emptyVariablesTable(collection) {
  const setByScript = scriptSetVariables(collection);
  const rows = (collection.variable ?? [])
    .filter((v) => !v.value && !setByScript.has(v.key))
    .map((v) => {
      const [what, where = ''] = (v.description ?? '').split(WHERE_MARKER);
      return `| \`${v.key}\` | ${cell(what)} | ${cell(where)} |`;
    });
  if (rows.length === 0) return 'Nothing to set: every variable has a value or is set by the collection.';
  return ['| Variable | What it is | Where to get it |', '|---|---|---|', ...rows].join('\n');
}

function secretValues(report) {
  const sources = [report.environment?.values, report.globals?.values, report.collection?.variable];
  return sources
    .flat()
    .filter((v) => v && SECRET_NAME.test(v.key) && typeof v.value === 'string' && v.value.length >= 4)
    .map((v) => v.value);
}

function callText(request) {
  const url = request?.url;
  if (!url || typeof url === 'string') return `${request?.method ?? ''} ${url ?? ''}`.trim();
  const host = Array.isArray(url.host) ? url.host.join('.') : (url.host ?? '');
  const port = url.port ? `:${url.port}` : '';
  const path = Array.isArray(url.path) ? url.path.join('/') : (url.path ?? '');
  const query = (url.query ?? [])
    .filter((q) => !q.disabled)
    .map((q) => `${q.key}=${SECRET_NAME.test(q.key) ? '***' : (q.value ?? '')}`)
    .join('&');
  return `${request.method} ${url.protocol ?? 'https'}://${host}${port}/${path}${query ? `?${query}` : ''}`;
}

export function summarizeReport(report) {
  const executions = report.run?.executions ?? [];
  const stats = report.run?.stats ?? {};
  const started = report.run?.timings?.started;
  const failedTests = stats.assertions?.failed ?? 0;
  const rows = executions.map((execution, index) => {
    const assertions = execution.assertions ?? [];
    const tests = assertions.map((a) => `${a.assertion} (${a.skipped ? 'skipped' : a.error ? 'FAIL' : 'pass'})`).join('; ');
    const response = execution.response;
    const status = execution.requestError
      ? `no response: ${execution.requestError.message ?? 'request error'}`
      : `${response?.code ?? ''} ${response?.status ?? ''}`;
    const failed = execution.requestError || assertions.some((a) => a.error);
    const result = failed ? 'FAIL' : assertions.length === 0 ? 'no tests' : 'pass';
    return `| ${index + 1} | ${cell(execution.item?.name)} | ${cell(callText(execution.request))} | ${cell(status)} | ${cell(tests)} | ${result} |`;
  });

  const text = [
    `# newman run: ${cell(report.collection?.info?.name ?? 'collection')}`,
    '',
    `Run started ${started ? new Date(started).toISOString() : 'unknown'}: ${stats.requests?.total ?? executions.length} requests, ` +
      `${stats.assertions?.total ?? 0} tests, ${failedTests} failed.`,
    '',
    '| # | Request | Call | Status | Tests | Result |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');

  const leaks = [];
  if (JWT.test(text)) leaks.push('a JWT-like string');
  if (secretValues(report).some((value) => text.includes(value))) leaks.push('the value of a secret variable');
  return { text, leaks, failed: failedTests > 0 || executions.some((e) => e.requestError) };
}

function main(argv) {
  const [command, file, ...rest] = argv;
  if (!command || !file) {
    console.error('usage: collection.mjs check|empty-vars <collection.json> | summary <newman-report.json> --out <file.md>');
    return 2;
  }

  if (command === 'check') {
    const { errors, warnings } = checkCollection(readJson(file));
    for (const e of errors) console.log(`error: ${e}`);
    for (const w of warnings) console.log(`warning: ${w}`);
    console.log(`${basename(file)}: ${errors.length} errors, ${warnings.length} warnings`);
    return errors.length ? 1 : 0;
  }

  if (command === 'empty-vars') {
    console.log(emptyVariablesTable(readJson(file)));
    return 0;
  }

  if (command === 'summary') {
    const outIndex = rest.indexOf('--out');
    const out = outIndex >= 0 ? rest[outIndex + 1] : undefined;
    if (!out) {
      console.error('summary needs --out <file.md>');
      return 2;
    }
    const { text, leaks, failed } = summarizeReport(readJson(file));
    if (leaks.length) {
      console.error(`refusing to write ${out}: the summary contains ${leaks.join(' and ')}`);
      return 1;
    }
    writeFileSync(out, text);
    console.log(`wrote ${out}${failed ? ' (the run has failures)' : ''}`);
    return 0;
  }

  console.error(`unknown command: ${command}`);
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
