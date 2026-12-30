import { emptyRealmResult, RealmResult, UserFinding } from './findings';
import { buildJsonReport, buildMarkdownReport, RunReport } from './report';

describe('realm permissions report', () => {
  const user = (overrides: Partial<UserFinding>): UserFinding => ({
    id: 'u1',
    username: 'kim',
    email: 'kim@gov.ab.ca',
    emailDomain: 'gov.ab.ca',
    enabled: true,
    roles: ['manage-users'],
    via: ['direct'],
    flags: [],
    checks: ['user-internal'],
    severity: 'info',
    ...overrides,
  });

  const acme: RealmResult = {
    ...emptyRealmResult('acme', 'findings'),
    clientsScanned: 3,
    users: [
      user({
        id: 'u2',
        username: 'jsmith',
        email: 'j.smith@gmail.com',
        emailDomain: 'gmail.com',
        flags: ['external-user'],
        checks: ['user-external'],
        severity: 'error',
      }),
      user({}),
    ],
    serviceAccounts: [
      {
        clientId: 'my-app',
        clientEnabled: true,
        username: 'service-account-my-app',
        roles: ['manage-users'],
        notAllowedRoles: ['manage-users'],
        via: ['direct'],
        flags: ['not-allowed'],
        checks: ['service-account-role'],
        severity: 'error',
      },
    ],
  };
  const clean: RealmResult = { ...emptyRealmResult('clean', 'ok'), clientsScanned: 2, users: [user({ id: 'u3' })] };
  const report: RunReport = {
    runId: 'run-1',
    checkedAt: '2026-12-31T07:00:00.000Z',
    allowedEmailDomains: ['gov.ab.ca'],
    allowSubdomains: true,
    realms: [
      acme,
      clean,
      { ...emptyRealmResult('big', 'ok'), truncated: true, clientsScanned: 500 },
      emptyRealmResult('old-demo', 'failed', '400 invalid_scope'),
      emptyRealmResult('skipped', 'excluded'),
    ],
  };

  it('lists only external users in the external users action table, across realms', () => {
    const markdown = buildMarkdownReport(report);

    const section = markdown.split('## Action needed: external users (all realms)')[1].split('\n## ')[0];
    expect(section).toContain('| acme | jsmith | j.smith@gmail.com | yes | manage-users | direct |');
    expect(section).not.toContain('kim');
  });

  it('lists service accounts not on the allow-list with the roles that are not allowed', () => {
    const markdown = buildMarkdownReport(report);

    expect(markdown).toContain('## Action needed: service accounts not on the allow-list (all realms)');
    expect(markdown).toContain('| acme | my-app | yes | manage-users | direct |');
  });

  it('has a section for realms with findings only, without empty tables', () => {
    const markdown = buildMarkdownReport(report);

    expect(markdown).toContain('## Realm: acme');
    expect(markdown).not.toContain('## Realm: clean');
    const acmeSection = markdown.split('## Realm: acme')[1].split('\n## ')[0];
    expect(acmeSection).toContain('### Users');
    expect(acmeSection).toContain('### Service accounts (clients)');
    expect(acmeSection).not.toContain('### Groups');
    expect(acmeSection).not.toContain('### Realm default role');
  });

  it('summarizes realm outcomes and lists failed, truncated and excluded realms', () => {
    const markdown = buildMarkdownReport(report);

    expect(markdown).toContain('| 4 | 2 | 1 | 1 | 1 | 1 |');
    expect(markdown).toContain('| old-demo | 400 invalid_scope |');
    expect(markdown).toContain('| big | 500 (cap) |');
    expect(markdown).toContain('## Excluded realms\n\nskipped');
    expect(markdown).toContain('2 realms had only `info` findings or none.');
    expect(markdown).toContain('Findings: 2 error, 0 warn, 2 info.');
  });

  it('escapes table separators in values', () => {
    const markdown = buildMarkdownReport({
      ...report,
      realms: [{ ...acme, users: [user({ username: 'a|b', flags: ['external-user'], severity: 'error' })] }],
    });

    expect(markdown).toContain('| acme | a\\|b |');
  });

  it('includes every realm, clean ones too, in the JSON report', () => {
    const json = JSON.parse(buildJsonReport(report));

    expect(json).toMatchObject({ runId: 'run-1', checkedAt: '2026-12-31T07:00:00.000Z' });
    expect(json.realms.map(({ realm, status }) => [realm, status])).toEqual([
      ['acme', 'findings'],
      ['clean', 'ok'],
      ['big', 'ok'],
      ['old-demo', 'failed'],
      ['skipped', 'excluded'],
    ]);
  });
});
