import { allRecords, isAtLeast, RealmResult } from './findings';
import type { ReportedSeverity } from './rules';

export interface RunReport {
  runId: string;
  checkedAt: string;
  allowedEmailDomains: string[];
  allowSubdomains: boolean;
  realms: RealmResult[];
}

export function buildJsonReport({ runId, checkedAt, realms }: RunReport): string {
  return JSON.stringify({ runId, checkedAt, realms }, null, 2);
}

const cell = (value: unknown): string =>
  `${value ?? ''}`.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const list = (values: string[]) => values.join(', ');
const yesNo = (value: boolean) => (value ? 'yes' : 'no');

function table(headers: string[], rows: unknown[][]): string[] {
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
    '',
  ];
}

const flagged = (records: { severity: ReportedSeverity }[]) =>
  records.filter(({ severity }) => isAtLeast(severity, 'warn')).length;

function realmSection(realm: RealmResult): string[] {
  const lines = [`## Realm: ${realm.realm}`, ''];
  if (realm.users.length > 0) {
    lines.push(
      '### Users',
      '',
      ...table(
        ['Severity', 'Username', 'Email', 'Enabled', 'Permissions', 'Granted via', 'Flags'],
        realm.users.map((u) => [
          u.severity,
          u.username,
          u.email ?? '(none)',
          yesNo(u.enabled),
          list(u.roles),
          list(u.via),
          list(u.flags),
        ]),
      ),
    );
  }
  if (realm.groups.length > 0) {
    lines.push(
      '### Groups',
      '',
      ...table(
        ['Severity', 'Group', 'Members', 'External members', 'Permissions', 'Granted via'],
        realm.groups.map((g) => [g.severity, g.path, g.memberCount, g.externalMemberCount, list(g.roles), list(g.via)]),
      ),
    );
  }
  if (realm.serviceAccounts.length > 0) {
    lines.push(
      '### Service accounts (clients)',
      '',
      ...table(
        ['Severity', 'Client ID', 'Client enabled', 'Service account user', 'Permissions', 'Granted via', 'Flags'],
        realm.serviceAccounts.map((s) => [
          s.severity,
          s.clientId,
          yesNo(s.clientEnabled),
          s.username,
          list(s.roles),
          list(s.via),
          list(s.flags),
        ]),
      ),
    );
  }
  if (realm.defaultRole) {
    const d = realm.defaultRole;
    lines.push(
      '### Realm default role',
      '',
      ...table(
        ['Severity', 'Role', 'Reaches', 'Path', 'Flags'],
        [[d.severity, d.name, list(d.roles), d.path.join(' → '), list(d.flags)]],
      ),
    );
  }
  if (realm.compositeRoles.length > 0) {
    lines.push(
      '### Composite roles reaching a monitored permission',
      '',
      ...table(
        ['Severity', 'Role', 'Type', 'Client', 'Reaches', 'Path', 'Holders'],
        realm.compositeRoles.map((c) => [
          c.severity,
          c.name,
          `${c.type} role`,
          c.client ?? '',
          list(c.roles),
          c.path.join(' → '),
          `${c.holders.users} users, ${c.holders.groups} groups`,
        ]),
      ),
    );
  }
  return lines;
}

/** The report for people: action items across realms first, then each realm with findings. */
export function buildMarkdownReport(report: RunReport): string {
  const { runId, checkedAt, allowedEmailDomains, allowSubdomains, realms } = report;
  const count = (status: RealmResult['status']) => realms.filter((realm) => realm.status === status).length;
  const users = realms.flatMap((realm) => realm.users);
  const groups = realms.flatMap((realm) => realm.groups);
  const serviceAccounts = realms.flatMap((realm) => realm.serviceAccounts);
  const compositeRoles = realms.flatMap((realm) => realm.compositeRoles);
  const defaultRoles = realms.flatMap(({ defaultRole }) => (defaultRole ? [defaultRole] : []));
  const records = realms.flatMap(allRecords);
  const bySeverity = (severity: string) => records.filter((record) => record.severity === severity).length;

  const lines = [
    '# Realm permissions report',
    '',
    `Run: ${checkedAt} (run ID \`${runId}\`)`,
    '',
    'Monitored permissions: every `realm-management` role with a severity other than `ignore` (see `roleSeverity`)',
    '',
    `Allowed email domains: ${allowedEmailDomains.join(', ') || '(none)'}` +
      (allowSubdomains ? ' (subdomains allowed)' : ''),
    '',
    '## Summary',
    '',
    ...table(
      ['Realms checked', 'Clean', 'With findings', 'Failed', 'Truncated', 'Excluded'],
      [
        [
          realms.length - count('excluded'),
          count('ok'),
          count('findings'),
          count('failed'),
          realms.filter(({ truncated }) => truncated).length,
          count('excluded'),
        ],
      ],
    ),
    ...table(
      ['Principal type', 'Holding a monitored permission', 'Flagged'],
      [
        ['Users', users.length, flagged(users)],
        ['Groups', groups.length, flagged(groups)],
        ['Service accounts', serviceAccounts.length, flagged(serviceAccounts)],
        ['Default roles', defaultRoles.length, flagged(defaultRoles)],
        ['Composite roles', compositeRoles.length, flagged(compositeRoles)],
      ],
    ),
    `Findings: ${bySeverity('error')} error, ${bySeverity('warn')} warn, ${bySeverity('info')} info.`,
    '',
  ];

  const external = realms.flatMap(({ realm, users }) =>
    users.filter(({ flags }) => flags.includes('external-user')).map((user) => ({ realm, ...user })),
  );
  if (external.length > 0) {
    lines.push(
      '## Action needed: external users (all realms)',
      '',
      ...table(
        ['Realm', 'Username', 'Email', 'Enabled', 'Permissions', 'Granted via'],
        external.map((u) => [u.realm, u.username, u.email ?? '(none)', yesNo(u.enabled), list(u.roles), list(u.via)]),
      ),
    );
  }

  const notAllowed = realms.flatMap(({ realm, serviceAccounts }) =>
    serviceAccounts.filter(({ flags }) => flags.includes('not-allowed')).map((account) => ({ realm, ...account })),
  );
  if (notAllowed.length > 0) {
    lines.push(
      '## Action needed: service accounts not on the allow-list (all realms)',
      '',
      ...table(
        ['Realm', 'Client ID', 'Client enabled', 'Permissions not allowed', 'Granted via'],
        notAllowed.map((s) => [s.realm, s.clientId, yesNo(s.clientEnabled), list(s.notAllowedRoles), list(s.via)]),
      ),
    );
  }

  for (const realm of realms.filter(({ status }) => status === 'findings')) {
    lines.push(...realmSection(realm));
  }

  const failed = realms.filter(({ status }) => status === 'failed');
  lines.push('## Failed realms', '');
  lines.push(...(failed.length > 0 ? table(['Realm', 'Reason'], failed.map((r) => [r.realm, r.error])) : ['None.', '']));

  const truncated = realms.filter(({ truncated }) => truncated);
  lines.push('## Truncated realms', '');
  lines.push(
    ...(truncated.length > 0
      ? table(['Realm', 'Clients scanned'], truncated.map((r) => [r.realm, `${r.clientsScanned} (cap)`]))
      : ['None.', '']),
  );

  const excluded = realms.filter(({ status }) => status === 'excluded');
  lines.push('## Excluded realms', '', excluded.length > 0 ? list(excluded.map(({ realm }) => realm)) : 'None.', '');

  lines.push('## Clean realms', '', `${count('ok')} realms had only \`info\` findings or none.`, '');
  return lines.join('\n');
}
