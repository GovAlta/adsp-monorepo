// Runs the alerts of rules/access-service.yaml in the ruler of a real Loki, with the example settings. OpenShift runs
// them in the same way. Do not use the query API here: it stops a query above 500 series, and the ruler does not.
// Needs Docker, oc and jq.
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { after, before, test } = require('node:test');
const { setTimeout: sleep } = require('node:timers/promises');
const { promisify } = require('node:util');
const { toParameters } = require('../alert-settings');

const run = promisify(execFile);
const example = require('./alert-settings.json').data;
const noLists = { ...example, EXCLUDED_IPS: '', APPROVED_CREATORS: '', NOISY_REFRESH_CLIENTS: '' };
const number = (key) => Number(example[key]);
const [EXCLUDED_IP, EXCLUDED_IPV6] = ['192.0.2.10', '2001:db8::10'];
const IP = '198.51.100.7';
const SEVERITY_KEYS = {
  KeycloakManyClientsFromOneIp: 'MANY_CLIENTS_SEVERITY',
  KeycloakLoginAfterFailures: 'LOGIN_AFTER_FAILURES_SEVERITY',
  KeycloakUnapprovedCreator: 'UNAPPROVED_CREATOR_SEVERITY',
  KeycloakNewAccountSecondIp: 'NEW_ACCOUNT_SECOND_IP_SEVERITY',
  KeycloakManyFailures: 'MANY_FAILURES_SEVERITY',
  KeycloakScriptedSignup: 'SCRIPTED_SIGNUP_SEVERITY',
  KeycloakSignInFromPod: 'SIGN_IN_FROM_POD_SEVERITY',
};

// The time of each event is a number of minutes before the query.
const user = (type, fields = {}, minutes = 1) => ({ minutes, event: { kind: 'user', type, clientIp: IP, ...fields } });
const admin = (type, fields = {}, minutes = 1) =>
  user(
    type,
    { kind: 'admin', clientId: 'robot', actorType: 'service-account', resourceType: 'CLIENT', ...fields },
    minutes,
  );
const times = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const address = (index) => `203.0.${index >> 8}.${index & 255}`;
const newUser = (clientIp, minutes, fields = {}) =>
  user('LOGIN', { userId: 'new-user', publicClient: true, accountAgeHours: 0, clientIp, ...fields }, minutes);

// `starts` is the value that the alert text shows. An alert without `starts` must stay silent.
// `needsList` marks a case that has a different result when the lists are empty.
const clients = number('MANY_CLIENTS_MIN_CLIENTS');
const failedClients = number('MANY_CLIENTS_MIN_FAILED');
const beforeSuccess = number('LOGIN_AFTER_FAILURES_MIN_FAILURES');
const perIp = number('MANY_FAILURES_PER_IP');
const total = number('MANY_FAILURES_TOTAL');
const signups = number('SCRIPTED_SIGNUP_MIN_PER_IP');
const tries = (count, failed, fields, minutes) =>
  times(count, (i) =>
    user(i < failed ? 'CLIENT_LOGIN_ERROR' : 'CLIENT_LOGIN', { clientId: `app-${i}`, ...fields }, minutes),
  );
const cases = {
  KeycloakManyClientsFromOneIp: {
    'enough clients, enough of them with a failure': { events: tries(clients, failedClients), starts: 1 },
    'failed sign-ins of people count as failures': {
      events: times(clients, (i) => user('LOGIN_ERROR', { clientId: `app-${i}` })),
      starts: 1,
    },
    'the same client ID in many realms': {
      events: times(clients, (i) => user('CLIENT_LOGIN_ERROR', { clientId: 'app', realmName: `realm-${i}` })),
      starts: 1,
    },
    'two addresses': {
      events: [...tries(clients, clients), ...tries(clients, clients, { clientIp: address(1) })],
      starts: 2,
    },
    'an address that starts with an excluded address': {
      events: tries(clients, clients, { clientIp: `${EXCLUDED_IP}0` }),
      starts: 1,
    },
    'one failed client too few': { events: tries(clients * 5, failedClients - 1) },
    'one client too few': { events: tries(clients - 1, clients - 1) },
    'the clients are spread over two addresses': {
      events: times(clients, (i) => user('CLIENT_LOGIN_ERROR', { clientId: `app-${i}`, clientIp: address(i % 2) })),
    },
    'an excluded address': { events: tries(clients, clients, { clientIp: EXCLUDED_IP }), needsList: true },
    'an excluded IPv6 address': { events: tries(clients, clients, { clientIp: EXCLUDED_IPV6 }), needsList: true },
    'too few failures in the last 10 minutes': {
      events: [...tries(clients, 0), ...tries(clients, clients, {}, 10.1)],
    },
    'too few clients in the last 10 minutes': {
      events: [...tries(clients, 0, {}, 10.1), ...tries(clients - 1, clients - 1)],
    },
    '1,500 clients': { events: tries(1500, 1500), starts: 1 },
    'successful sign-ins of people do not count as clients': {
      events: [
        ...times(clients * 5, (i) => user('LOGIN', { clientId: `site-${i}` })),
        ...tries(clients - 1, clients - 1),
      ],
    },
    'one busy client': { events: times(1500, () => user('CLIENT_LOGIN', { clientId: 'app' })) },
  },
  KeycloakLoginAfterFailures: {
    'failures, then a success': { events: tries(beforeSuccess + 1, beforeSuccess, { clientId: 'app' }), starts: 1 },
    'one failure too few': { events: tries(beforeSuccess, beforeSuccess - 1, { clientId: 'app' }) },
    'the failures are older than 15 minutes': {
      events: [
        ...tries(beforeSuccess, beforeSuccess, { clientId: 'app' }, 15.1),
        user('CLIENT_LOGIN', { clientId: 'app' }),
      ],
    },
    'the success is older than 15 minutes': {
      events: [
        user('CLIENT_LOGIN', { clientId: 'app' }, 15.1),
        ...tries(beforeSuccess, beforeSuccess, { clientId: 'app' }),
      ],
    },
    'the success is for another client': { events: tries(beforeSuccess * 5, beforeSuccess * 4) },
    'the success is for the same client ID in another realm': {
      events: [
        ...tries(beforeSuccess, beforeSuccess, { clientId: 'app' }),
        user('CLIENT_LOGIN', { clientId: 'app', realmName: 'other-realm' }),
      ],
    },
    'the success is from another address': {
      events: [
        ...tries(beforeSuccess, beforeSuccess, { clientId: 'app' }),
        user('CLIENT_LOGIN', { clientId: 'app', clientIp: address(1) }),
      ],
    },
    'an excluded address': {
      events: tries(beforeSuccess + 1, beforeSuccess, { clientId: 'app', clientIp: EXCLUDED_IP }),
      needsList: true,
    },
  },
  KeycloakUnapprovedCreator: {
    'a service account creates each type of object': {
      events: ['USER', 'CLIENT', 'REALM_ROLE', 'CLIENT_ROLE'].map((resourceType) => admin('CREATE', { resourceType })),
      starts: 4,
    },
    'from an excluded address': { events: [admin('CREATE', { clientIp: EXCLUDED_IP })], starts: 1 },
    'with no address': { events: [admin('CREATE', { clientIp: undefined })], starts: 1 },
    'with no client ID': { events: [admin('CREATE', { clientId: undefined })], starts: 1 },
    'a name that starts with an approved name': {
      events: [admin('CREATE', { clientId: 'approved-robot-2' })],
      starts: 1,
    },
    'a client registers itself': { events: [user('CLIENT_REGISTER')], starts: 1 },
    'an approved service account': {
      events: ['approved-robot', 'urn:example:robot'].map((clientId) => admin('CREATE', { clientId })),
      needsList: true,
    },
    'a person creates a user': { events: [admin('CREATE', { actorType: 'person', resourceType: 'USER' })] },
    'a service account changes or deletes a client': { events: [admin('UPDATE'), admin('DELETE')] },
    'a service account creates a group': { events: [admin('CREATE', { resourceType: 'GROUP' })] },
    'a client registers itself from an excluded address': {
      events: [user('CLIENT_REGISTER', { clientIp: EXCLUDED_IP })],
      needsList: true,
    },
  },
  KeycloakNewAccountSecondIp: {
    'a second address after 2 hours': { events: [newUser(IP, 121), newUser(address(1), 1)], starts: 1 },
    'a second address after 20 hours': {
      events: [newUser(IP, 1201), newUser(address(1), 1, { accountAgeHours: 20 })],
      starts: 1,
    },
    'token events of a public client': {
      events: [newUser(IP, 30), newUser(address(1), 1, { type: 'REFRESH_TOKEN' })],
      starts: 1,
    },
    'two IPv6 networks': {
      events: [newUser('2001:db8:1:1:0:0:0:5', 30), newUser('2001:db8:1:2:0:0:0:5', 1)],
      starts: 1,
    },
    'one address': { events: [newUser(IP, 30), newUser(IP, 1)] },
    'one IPv6 network, in the full and the short form': {
      events: [
        newUser('2001:db8:1:1:aa:bb:cc:dd', 30),
        newUser('2001:db8:1:1::5', 2),
        newUser('2001:db8:1:1:0:0:0:9', 1),
      ],
    },
    'two users with one address each': { events: [newUser(IP, 1), newUser(address(1), 1, { userId: 'other-user' })] },
    'an old account': {
      events: [IP, address(1)].map((ip) => newUser(ip, 1, { accountAgeHours: number('NEW_ACCOUNT_MAX_AGE_HOURS') })),
    },
    'the server of a confidential client': {
      events: [newUser(IP, 2), newUser(address(1), 1, { type: 'CODE_TO_TOKEN', publicClient: false })],
    },
    'a second address 8 minutes ago': { events: [newUser(IP, 180), newUser(address(1), 8.5)], starts: 1 },
    'no event in the last 10 minutes': { events: [newUser(IP, 180), newUser(address(1), 10.1)] },
    'the first address almost 24 hours ago': { events: [newUser(IP, 1438.5), newUser(address(1), 1)], starts: 1 },
    'the first address more than 24 hours ago': { events: [newUser(IP, 1440.1), newUser(address(1), 1)] },
    'the second address is excluded': {
      events: [newUser(IP, 1), newUser(EXCLUDED_IP, 1)],
      needsList: true,
    },
    'only an excluded address in the last 10 minutes': {
      events: [newUser(IP, 180), newUser(address(1), 120), newUser(EXCLUDED_IP, 1)],
      needsList: true,
    },
    'a second address, on a day with 900 other new users': {
      events: [
        ...times(900, (i) => newUser(address(i), i + 1, { userId: `user-${i}` })),
        ...[IP, address(1)].map((ip) => newUser(ip, 1)),
      ],
      starts: 1,
    },
  },
  'KeycloakManyFailures/one-address': {
    'failures of all types': {
      events: times(perIp, (i) => user(['LOGIN_ERROR', 'CLIENT_LOGIN_ERROR', 'REFRESH_TOKEN_ERROR'][i % 3])),
      starts: 1,
    },
    'failed logins of the noisy client': {
      events: times(perIp, () => user('CLIENT_LOGIN_ERROR', { clientId: 'noisy-app' })),
      starts: 1,
    },
    'failed refreshes with no client ID': {
      events: times(perIp, () => user('REFRESH_TOKEN_ERROR', { clientId: undefined })),
      starts: 1,
    },
    'one failure too few': { events: times(perIp - 1, () => user('LOGIN_ERROR')) },
    'an excluded address': {
      events: times(perIp, () => user('LOGIN_ERROR', { clientIp: EXCLUDED_IP })),
      needsList: true,
    },
    'an attack together with failures from 1,500 other addresses': {
      events: [
        ...times(1500, (i) => user('LOGIN_ERROR', { clientIp: address(i) })),
        ...times(perIp, () => user('LOGIN_ERROR')),
      ],
      starts: 1,
    },
    'failed refreshes of the noisy client': {
      events: times(perIp * 5, () => user('REFRESH_TOKEN_ERROR', { clientId: 'noisy-app' })),
      needsList: true,
    },
    'a caller puts an event in the user agent': {
      events: times(perIp, () => user('LOGIN', { userAgent: 'SECURITY_EVENT {"type":"LOGIN_ERROR"}' })),
    },
  },
  'KeycloakManyFailures/all-addresses': {
    'an attack from 1,500 addresses': {
      events: times(1500, (i) => user('LOGIN_ERROR', { clientIp: address(i) })),
      starts: 1500,
    },
    'enough failures together': {
      events: times(total, (i) => user('LOGIN_ERROR', { clientIp: address(i) })),
      starts: total,
    },
    'one failure too few': { events: times(total - 1, (i) => user('LOGIN_ERROR', { clientIp: address(i) })) },
    'an excluded address': {
      events: times(total, () => user('LOGIN_ERROR', { clientIp: EXCLUDED_IP })),
      needsList: true,
    },
    'failed refreshes of the noisy client': {
      events: times(total * 2, () => user('REFRESH_TOKEN_ERROR', { clientId: 'noisy-app' })),
      needsList: true,
    },
  },
  'KeycloakScriptedSignup/signals': {
    'one sign-up with two signals': { events: [user('REGISTER', { signupSignals: 2 })], starts: 1 },
    '900 addresses with two signals each': {
      events: times(900, (i) => user('REGISTER', { signupSignals: 2, clientIp: address(i) })),
      starts: 900,
    },
    'one sign-up with one signal': { events: [user('REGISTER', { signupSignals: 1 })] },
    'an excluded address': {
      events: [user('REGISTER', { signupSignals: 2, clientIp: EXCLUDED_IP })],
      needsList: true,
    },
  },
  'KeycloakScriptedSignup/repeated': {
    'enough sign-ups from one address, one with a signal': {
      events: times(signups, (i) => user('REGISTER', { signupSignals: i === 0 ? 1 : 0 }, 1 + i * 10)),
      starts: 1,
    },
    'enough sign-ups with no signal': { events: times(signups, () => user('REGISTER', { signupSignals: 0 })) },
    'one sign-up with one signal': { events: [user('REGISTER', { signupSignals: 1 })] },
    '600 addresses': {
      events: times(600 * signups, (i) =>
        user('REGISTER', { signupSignals: i < 600 ? 1 : 0, clientIp: address(i % 600) }),
      ),
      starts: 600,
    },
    'the signal is older than 1 hour': {
      events: [
        user('REGISTER', { signupSignals: 1 }, 60.1),
        ...times(signups, () => user('REGISTER', { signupSignals: 0 })),
      ],
    },
    'too few sign-ups in the last hour': {
      events: [
        ...times(signups, () => user('REGISTER', { signupSignals: 0 }, 60.1)),
        ...times(signups - 1, () => user('REGISTER', { signupSignals: 1 })),
      ],
    },
    'an excluded address': {
      events: times(signups, () => user('REGISTER', { signupSignals: 1, clientIp: EXCLUDED_IP })),
      needsList: true,
    },
  },
  KeycloakSignInFromPod: {
    'each type of sign-in from a loopback address': {
      events: [
        ...['LOGIN', 'LOGIN_ERROR', 'CLIENT_LOGIN', 'CLIENT_LOGIN_ERROR'].map((type) =>
          user(type, { clientIp: '127.0.0.1' }),
        ),
        ...['::1', '0:0:0:0:0:0:0:1'].map((clientIp) => user('LOGIN', { clientIp })),
      ],
      starts: 6,
    },
    'other addresses': {
      events: ['192.0.2.200', '10.127.0.1', '2001:db8::1', IP].map((clientIp) => user('LOGIN', { clientIp })),
    },
    'other events from a loopback address': {
      events: [user('REFRESH_TOKEN', { clientIp: '127.0.0.1' }), admin('UPDATE', { clientIp: '127.0.0.1' })],
    },
  },
};
// The time window of each rule in minutes, and events that start the alert. The ruler reads the events some seconds
// after the test sends them, so the first case is 90 seconds inside the window.
const windows = {
  KeycloakManyClientsFromOneIp: [10, 1, (minutes) => tries(clients, clients, {}, minutes)],
  KeycloakLoginAfterFailures: [
    15,
    1,
    (minutes) => tries(beforeSuccess + 1, beforeSuccess, { clientId: 'app' }, minutes),
  ],
  KeycloakUnapprovedCreator: [5, 1, (minutes) => [admin('CREATE', {}, minutes)]],
  'KeycloakManyFailures/one-address': [5, 1, (minutes) => times(perIp, () => user('LOGIN_ERROR', {}, minutes))],
  'KeycloakManyFailures/all-addresses': [5, total, (minutes) => times(total, () => user('LOGIN_ERROR', {}, minutes))],
  'KeycloakScriptedSignup/signals': [60, 1, (minutes) => [user('REGISTER', { signupSignals: 2 }, minutes)]],
  'KeycloakScriptedSignup/repeated': [
    60,
    1,
    (minutes) => times(signups, () => user('REGISTER', { signupSignals: 1 }, minutes)),
  ],
  KeycloakSignInFromPod: [5, 1, (minutes) => [user('LOGIN', { clientIp: '127.0.0.1' }, minutes)]],
};
for (const [rule, [minutes, starts, events]] of Object.entries(windows)) {
  cases[rule][`events almost ${minutes} minutes old`] = { events: events(minutes - 1.5), starts };
  cases[rule][`events older than ${minutes} minutes`] = { events: events(minutes + 0.1) };
}
const list = Object.entries(cases).flatMap(([rule, byName]) =>
  Object.entries(byName).map(([name, details]) => ({ rule, name, ...details })),
);
list.forEach((entry, index) => (entry.namespace = `case-${index}`));

const container = `access-service-alerts-test-${process.pid}`;
const directory = mkdtempSync(join(tmpdir(), 'access-service-alerts-'));
let loki;
let withLists;
let withoutLists;
let items;
let results;

async function render(name, settings, removedKey) {
  const file = join(directory, `${name}.env`);
  const lines = Object.entries(toParameters(settings).parameters).filter(([key]) => key !== removedKey);
  writeFileSync(file, lines.map(([key, value]) => `${key}=${value}\n`).join(''));
  const { stdout } = await run(join(__dirname, '..', 'render-manifests.sh'), ['dev', file], { maxBuffer: 1e8 });
  return JSON.parse(stdout).items;
}
const rulesOf = (objects) =>
  objects
    .filter((item) => item.metadata.name === 'access-service-security-alerts')
    .flatMap((item) => item.spec.groups)
    .flatMap((group) => group.rules);
const byName = (objects) =>
  Object.fromEntries(rulesOf(objects).map((rule) => [[rule.alert, rule.labels.check].filter(Boolean).join('/'), rule]));

// The collector puts the log line in the field `message`. This is the real form of a line of Keycloak.
function logLine({ event }) {
  const record = {
    timestamp: '2026-12-31T15:00:00.000Z',
    level: 'info',
    message: `Keycloak ${event.kind} event ${event.type}`,
    service: 'access-service',
    realmId: 'a5ff3ddf-1fa4-46b2-95f6-231941814aeb',
    realmName: 'acme',
    clientId: 'web',
    userAgent: 'Mozilla/5.0',
    userAgentClass: 'browser',
    ...event,
  };
  const prefix =
    '2026-12-31 15:00:00,000 traceId=, parentId=, spanId=, sampled= INFO  ' +
    '[ca.ab.gov.adsp.access.SecurityEventListenerProviderFactory] (executor-thread-1) SECURITY_EVENT ';
  return JSON.stringify({ level: 'info', message: prefix + JSON.stringify(record) });
}

async function push({ namespace, events }, now) {
  const values = [...events]
    .sort((a, b) => b.minutes - a.minutes)
    .map((entry, index) => [String(BigInt(now - entry.minutes * 60_000) * 1_000_000n + BigInt(index)), logLine(entry)]);
  const stream = { kubernetes_namespace_name: namespace, kubernetes_container_name: 'access-service' };
  const response = await fetch(`${loki}/loki/api/v1/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ streams: [{ stream, values }] }),
  });
  assert.equal(response.status, 204, await response.text());
}

async function getJson(path) {
  const response = await fetch(`${loki}${path}`);
  const text = await response.text();
  assert.equal(response.status, 200, text);
  return JSON.parse(text).data;
}

async function waitFor(what, seconds, isReady) {
  for (let i = 0; i < seconds * 4; i++) {
    if (await isReady().catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`Timeout: ${what}`);
}

// Each case has its own namespace and its own rule group.
function writeRules() {
  const groups = list.flatMap(({ rule, namespace, needsList }) =>
    Object.entries(needsList ? { lists: withLists } : { lists: withLists, 'no-lists': withoutLists })
      .filter(([, rules]) => rules[rule])
      .map(([settings, rules]) => ({
        name: `${namespace}/${settings}`,
        interval: '5s',
        rules: [JSON.parse(JSON.stringify(rules[rule]).replaceAll('adsp-dev', namespace))],
      })),
  );
  // `fake` is the tenant of a Loki without authentication. Loki runs as another user, which must read the file.
  mkdirSync(join(directory, 'rules', 'fake'), { recursive: true });
  writeFileSync(join(directory, 'rules', 'fake', 'rules.yaml'), JSON.stringify({ groups }));
  chmodSync(directory, 0o755);
  return groups.length;
}

async function runRules() {
  const groupCount = writeRules();
  await run('docker', [
    ...['run', '-d', '--name', container, '-p', '127.0.0.1::3100', '--tmpfs', '/loki:mode=1777'],
    ...['-v', `${join(directory, 'rules')}:/rules:ro`, 'grafana/loki:3.6.0'],
    '-config.file=/etc/loki/local-config.yaml',
    '-ruler.storage.type=local',
    '-ruler.storage.local.directory=/rules',
    '-querier.max-query-series=500',
    '-validation.reject-old-samples=false',
    '-distributor.ingestion-rate-limit-mb=100',
    '-distributor.ingestion-burst-size-mb=100',
  ]);
  const { stdout } = await run('docker', ['port', container, '3100']);
  loki = `http://127.0.0.1:${stdout.trim().split(':').pop()}`;
  await waitFor('Loki is not ready', 60, async () => (await fetch(`${loki}/ready`)).ok);
  const now = Date.now();
  await Promise.all(list.map((entry) => push(entry, now)));
  // Loki does not find events older than 3 hours before they are in a stored chunk.
  await fetch(`${loki}/flush`, { method: 'POST' });
  const sent = list.reduce((sum, { events }) => sum + events.length, 0);
  const count = new URLSearchParams({
    query: 'sum(count_over_time({kubernetes_container_name="access-service"} [25h]))',
  });
  await waitFor('Loki does not return all events', 30, async () => {
    const { result } = await getJson(`/loki/api/v1/query?${count}`);
    return Number(result[0].value[1]) === sent;
  });
  const visible = Date.now();
  await waitFor('The ruler did not run all rules', 60, async () => {
    const { groups } = await getJson('/prometheus/api/v1/rules');
    results = Object.fromEntries(groups.map((group) => [group.name, group.rules[0]]));
    return groups.length === groupCount && groups.every(({ rules }) => Date.parse(rules[0].lastEvaluation) > visible);
  });
}

before(
  async () => {
    const [lists, noListItems] = await Promise.all([render('lists', example), render('no-lists', noLists)]);
    items = lists;
    [withLists, withoutLists] = [byName(lists), byName(noListItems)];
    await runRules();
  },
  { timeout: 180_000 },
);
after(async () => {
  await run('docker', ['rm', '-f', container]).catch(() => {});
  rmSync(directory, { recursive: true, force: true });
});

for (const { rule, name, namespace, starts, needsList } of list) {
  const title = `${rule} ${starts ? 'starts' : 'does not start'}: ${name}`;
  for (const settings of needsList ? ['lists'] : ['lists', 'no-lists']) {
    test(settings === 'lists' ? title : `${title}, with empty lists`, () => {
      const result = results[`${namespace}/${settings}`];
      assert.ok(result, `The rule ${rule} does not exist`);
      assert.equal(result.health, 'ok', result.lastError);
      assert.deepEqual(
        result.alerts.map(({ value }) => Number(value)),
        starts ? [starts] : [],
      );
    });
  }
}

test('the rendered objects have no parameter without a value', () => {
  assert.equal(Object.keys(withLists).length, 9);
  assert.doesNotMatch(JSON.stringify(items), /\$\{/);
});

test('each severity setting changes only its own alert', async () => {
  await Promise.all(
    Object.entries(SEVERITY_KEYS).map(async ([alert, key]) => {
      const rules = rulesOf(await render(key, { ...example, [key]: 'warning' }));
      const changed = rules.filter((rule) => rule.labels.severity === 'warning').map((rule) => rule.alert);
      assert.deepEqual([...new Set(changed)], [alert]);
      assert.ok(rules.filter((rule) => rule.alert === alert).every((rule) => rule.labels.severity === 'warning'));
    }),
  );
});

test('the render stops and names the setting when one is missing', async () => {
  await Promise.all(
    Object.keys(example).map((key) =>
      assert.rejects(render(`without-${key}`, example, key), (error) => {
        assert.match(error.stderr, new RegExp(`\\b${key}\\b`));
        return true;
      }),
    ),
  );
});

test('the link in each alert opens the events of its namespace', () => {
  for (const rule of Object.values(withLists)) {
    const url = new URL(rule.annotations.first_steps.match(/https:\S+/)[0]);
    assert.equal(url.pathname, '/monitoring/logs');
    assert.equal(
      url.searchParams.get('q'),
      '{kubernetes_namespace_name="adsp-dev", kubernetes_container_name="access-service"} |= "SECURITY_EVENT"',
    );
  }
});
