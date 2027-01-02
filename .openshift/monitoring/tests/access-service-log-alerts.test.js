// Runs the queries of rules/access-service.yaml in a real Loki, with the example settings. Needs Docker, oc and jq.
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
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
    'events older than 10 minutes': { events: tries(clients, clients, {}, 11) },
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
    'no event in the last 2 hours': { events: [newUser(IP, 180), newUser(address(1), 121)] },
    'many normal users in one day': {
      events: times(900, (i) => newUser(address(i), i + 1, { userId: `user-${i}` })),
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
    'events older than 5 minutes': { events: times(perIp, () => user('LOGIN_ERROR', {}, 6)) },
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
  },
  'KeycloakScriptedSignup/repeated': {
    'enough sign-ups from one address, one with a signal': {
      events: times(signups, (i) => user('REGISTER', { signupSignals: i === 0 ? 1 : 0 }, 1 + i * 10)),
      starts: 1,
    },
    'enough sign-ups with no signal': { events: times(signups, () => user('REGISTER', { signupSignals: 0 })) },
    'one sign-up with one signal': { events: [user('REGISTER', { signupSignals: 1 })] },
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
const list = Object.entries(cases).flatMap(([rule, byName]) =>
  Object.entries(byName).map(([name, details]) => ({ rule, name, ...details })),
);
list.forEach((entry, index) => (entry.namespace = `case-${index}`));

const container = `access-service-alerts-test-${process.pid}`;
const directory = mkdtempSync(join(tmpdir(), 'access-service-alerts-'));
const now = Date.now();
let loki;
let withLists;
let withoutLists;
let items;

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

async function push({ namespace, events }) {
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

async function query(expression) {
  const response = await fetch(
    `${loki}/loki/api/v1/query?${new URLSearchParams({ query: expression, time: `${now}000000` })}`,
  );
  const text = await response.text();
  assert.equal(response.status, 200, `${text}\n${expression}`);
  return JSON.parse(text).data.result.map(({ value }) => Number(value[1]));
}

async function waitFor(what, seconds, isReady) {
  for (let i = 0; i < seconds * 4; i++) {
    if (await isReady().catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`Timeout: ${what}`);
}

async function startLoki() {
  await run('docker', [
    ...['run', '-d', '--name', container, '-p', '127.0.0.1::3100', '--tmpfs', '/loki:mode=1777', 'grafana/loki:3.6.0'],
    '-config.file=/etc/loki/local-config.yaml',
    '-querier.max-query-series=500',
    '-validation.reject-old-samples=false',
    '-distributor.ingestion-rate-limit-mb=100',
    '-distributor.ingestion-burst-size-mb=100',
  ]);
  const { stdout } = await run('docker', ['port', container, '3100']);
  loki = `http://127.0.0.1:${stdout.trim().split(':').pop()}`;
  await waitFor('Loki is not ready', 60, async () => (await fetch(`${loki}/ready`)).ok);
  await Promise.all(list.map(push));
  // Loki does not find events older than 3 hours before they are in a stored chunk.
  await fetch(`${loki}/flush`, { method: 'POST' });
  const sent = list.reduce((sum, { events }) => sum + events.length, 0);
  await waitFor('Loki does not return all events', 30, async () => {
    const [found] = await query('sum(count_over_time({kubernetes_container_name="access-service"} [25h]))');
    return found === sent;
  });
}

before(
  async () => {
    [withLists, withoutLists] = (
      await Promise.all([render('lists', example), render('no-lists', noLists), startLoki()])
    ).slice(0, 2);
    items = withLists;
    [withLists, withoutLists] = [byName(withLists), byName(withoutLists)];
  },
  { timeout: 120_000 },
);
after(async () => {
  rmSync(directory, { recursive: true, force: true });
  await run('docker', ['rm', '-f', container]).catch(() => {});
});

const inNamespace = (rule, namespace) => rule.expr.replaceAll('adsp-dev', namespace);
for (const { rule, name, namespace, starts, needsList } of list) {
  const title = `${rule} ${starts ? 'starts' : 'does not start'}: ${name}`;
  const expected = starts ? [starts] : [];
  test(title, async () => {
    assert.ok(withLists[rule], `The rule ${rule} does not exist`);
    assert.deepEqual(await query(inNamespace(withLists[rule], namespace)), expected);
  });
  if (!needsList) {
    test(`${title}, with empty lists`, async () => {
      assert.ok(withoutLists[rule], `The rule ${rule} does not exist`);
      assert.deepEqual(await query(inNamespace(withoutLists[rule], namespace)), expected);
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
