import type { RealmPermissionsRules, ReportedSeverity, Severity } from './rules';
import type { Grant, RealmScan, ScannedUser } from './traversal';

const RANK: Record<Severity, number> = { ignore: 0, info: 1, warn: 2, error: 3 };
const SERVICE_ACCOUNT_PREFIX = 'service-account-';

export function maxSeverity(severities: Severity[]): Severity {
  return severities.reduce<Severity>((max, severity) => (RANK[severity] > RANK[max] ? severity : max), 'ignore');
}

export function minSeverity(a: Severity, b: Severity): Severity {
  return RANK[a] <= RANK[b] ? a : b;
}

export function isAtLeast(severity: Severity, threshold: Severity): boolean {
  return RANK[severity] >= RANK[threshold];
}

export function roleSeverity(rules: RealmPermissionsRules, roleName: string): Severity {
  return rules.roleSeverity[roleName] ?? rules.unlistedRoleSeverity;
}

export function isMonitored(rules: RealmPermissionsRules, roleName: string): boolean {
  return roleSeverity(rules, roleName) !== 'ignore';
}

/** The part after the last `@`, lowercased; undefined when there is no email or no domain. */
export function emailDomain(email?: string): string | undefined {
  const at = email?.lastIndexOf('@') ?? -1;
  const domain = at >= 0 ? email.slice(at + 1).trim().toLowerCase() : '';
  return domain || undefined;
}

/** Whole domain labels only: `evilgov.ab.ca` and `gov.ab.ca.evil.com` don't match `gov.ab.ca`. */
export function isAllowedDomain(
  domain: string | undefined,
  { allowedEmailDomains, allowSubdomains }: Pick<RealmPermissionsRules, 'allowedEmailDomains' | 'allowSubdomains'>,
): boolean {
  if (!domain) {
    return false;
  }
  return allowedEmailDomains.some((allowed) => {
    const value = allowed.trim().toLowerCase();
    return domain === value || (allowSubdomains && domain.endsWith(`.${value}`));
  });
}

interface Finding {
  roles: string[];
  checks: string[];
  severity: ReportedSeverity;
}

export interface UserFinding extends Finding {
  id: string;
  username: string;
  email: string | null;
  emailDomain: string | null;
  enabled: boolean;
  via: string[];
  flags: string[];
}

export interface GroupFinding extends Finding {
  id: string;
  path: string;
  memberCount: number;
  externalMemberCount: number;
  via: string[];
}

export interface ServiceAccountFinding extends Finding {
  clientId: string;
  clientEnabled: boolean;
  username: string;
  notAllowedRoles: string[];
  via: string[];
  flags: string[];
}

export interface DefaultRoleFinding extends Finding {
  name: string;
  path: string[];
  flags: string[];
}

export interface CompositeRoleFinding extends Finding {
  name: string;
  type: 'realm' | 'client';
  client: string | null;
  path: string[];
  holders: { users: number; groups: number };
}

export type RealmStatus = 'ok' | 'findings' | 'failed' | 'excluded';

export interface RealmResult {
  realm: string;
  status: RealmStatus;
  truncated: boolean;
  clientsScanned: number | null;
  error: string | null;
  users: UserFinding[];
  groups: GroupFinding[];
  serviceAccounts: ServiceAccountFinding[];
  defaultRole: DefaultRoleFinding | null;
  compositeRoles: CompositeRoleFinding[];
}

export function emptyRealmResult(realm: string, status: RealmStatus, error: string = null): RealmResult {
  return {
    realm,
    status,
    truncated: false,
    clientsScanned: null,
    error,
    users: [],
    groups: [],
    serviceAccounts: [],
    defaultRole: null,
    compositeRoles: [],
  };
}

type CheckResult = [check: string, severity: Severity];

/** Keeps the checks that are reported and returns them with the highest severity, or undefined if none is. */
function reported(results: CheckResult[]): { checks: string[]; severity: ReportedSeverity } | undefined {
  const kept = results.filter(([, severity]) => severity !== 'ignore');
  if (kept.length === 0) {
    return undefined;
  }
  return {
    checks: kept.map(([check]) => check),
    severity: maxSeverity(kept.map(([, severity]) => severity)) as ReportedSeverity,
  };
}

const unique = <T>(values: T[]) => [...new Set(values)];

export function allRecords(result: RealmResult): Finding[] {
  return [
    ...result.users,
    ...result.groups,
    ...result.serviceAccounts,
    ...(result.defaultRole ? [result.defaultRole] : []),
    ...result.compositeRoles,
  ];
}

/** Applies the rules to a realm's scan: who is flagged, by which checks, at which severity. */
export function evaluateRealm(scan: RealmScan, rules: RealmPermissionsRules): RealmResult {
  const { principalSeverity, checks } = rules;
  const bySeverity = (roles: string[]) =>
    unique(roles.filter((role) => isMonitored(rules, role))).sort(
      (a, b) => RANK[roleSeverity(rules, b)] - RANK[roleSeverity(rules, a)] || a.localeCompare(b),
    );
  const highest = (roles: string[]) => maxSeverity(roles.map((role) => roleSeverity(rules, role)));
  const monitoredGrants = (grants: Grant[]) => grants.filter(({ reaches }) => reaches.some((r) => isMonitored(rules, r)));

  const clientsByServiceAccount = new Map(
    Object.entries(scan.clients).map(([id, client]) => [`${SERVICE_ACCOUNT_PREFIX}${client.clientId}`.toLowerCase(), id]),
  );
  const serviceAccountClient = (user: ScannedUser) => {
    const id =
      (user.serviceAccountClientId && scan.clients[user.serviceAccountClientId] ? user.serviceAccountClientId : null) ??
      clientsByServiceAccount.get(user.username?.toLowerCase());
    return id ? scan.clients[id] : undefined;
  };
  const isExternal = (user: ScannedUser) => !isAllowedDomain(emailDomain(user.email), rules);

  const users: UserFinding[] = [];
  const serviceAccounts: ServiceAccountFinding[] = [];
  const externalIds = new Set<string>();
  for (const user of scan.users) {
    const grants = monitoredGrants(user.grants);
    const roles = bySeverity(grants.flatMap(({ reaches }) => reaches));
    if (roles.length === 0) {
      continue;
    }
    const via = unique(grants.map(({ via }) => via));

    const client = serviceAccountClient(user);
    if (client) {
      const allowed = new Set(
        rules.allowedServiceAccounts
          .filter(({ clientId, realms }) => clientId === client.clientId && (realms.includes('*') || realms.includes(scan.realm)))
          .flatMap(({ roles }) => roles),
      );
      const notAllowedRoles = roles.filter((role) => !allowed.has(role));
      const result = reported([
        notAllowedRoles.length > 0
          ? ['service-account-role', minSeverity(principalSeverity.serviceAccount, highest(notAllowedRoles))]
          : ['service-account-allowed', minSeverity(principalSeverity.allowedServiceAccount, highest(roles))],
      ]);
      if (result) {
        serviceAccounts.push({
          clientId: client.clientId,
          clientEnabled: client.enabled,
          username: user.username,
          roles,
          notAllowedRoles,
          via,
          flags: [notAllowedRoles.length > 0 ? 'not-allowed' : 'allowed', ...(client.enabled ? [] : ['client-disabled'])],
          ...result,
        });
      }
      continue;
    }

    const domain = emailDomain(user.email);
    const external = isExternal(user);
    const disabled = user.enabled === false;
    const unverified = !!user.email && user.emailVerified === false;
    if (external) {
      externalIds.add(user.id);
    }
    const result = reported([
      external
        ? ['user-external', principalSeverity.externalUser]
        : ['user-internal', minSeverity(principalSeverity.internalUser, highest(roles))],
      ...(disabled ? [['user-disabled', checks.disabledUser] as CheckResult] : []),
      ...(unverified ? [['user-unverified-email', checks.unverifiedEmail] as CheckResult] : []),
    ]);
    if (result) {
      users.push({
        id: user.id,
        username: user.username,
        email: user.email ?? null,
        emailDomain: domain ?? null,
        enabled: !disabled,
        roles,
        via,
        flags: [
          ...(external ? ['external-user'] : []),
          ...(disabled ? ['disabled'] : []),
          ...(unverified ? ['unverified-email'] : []),
        ],
        ...result,
      });
    }
  }

  const groups: GroupFinding[] = [];
  for (const group of scan.groups) {
    const grants = monitoredGrants(group.grants);
    const roles = bySeverity(grants.flatMap(({ reaches }) => reaches));
    if (roles.length === 0) {
      continue;
    }
    const externalMemberCount = group.memberIds.filter((id) => externalIds.has(id)).length;
    const result = reported([
      ['group-role', minSeverity(principalSeverity.group, highest(roles))],
      ...(externalMemberCount > 0 ? [['group-external-member', principalSeverity.externalUser] as CheckResult] : []),
    ]);
    if (result) {
      groups.push({
        id: group.id,
        path: group.path,
        memberCount: group.memberIds.length,
        externalMemberCount,
        roles,
        via: unique(grants.map(({ via }) => via)),
        ...result,
      });
    }
  }

  let defaultRole: DefaultRoleFinding = null;
  const defaultReaches = Object.keys(scan.defaultRole.paths);
  const defaultMonitored = bySeverity(defaultReaches);
  if (defaultReaches.length > 0) {
    const result = reported([
      defaultMonitored.length > 0
        ? ['default-role-monitored', minSeverity(principalSeverity.defaultRole, highest(defaultMonitored))]
        : ['default-role-management-role', checks.defaultRoleAnyManagementRole],
    ]);
    if (result) {
      const roles = defaultMonitored.length > 0 ? defaultMonitored : [...defaultReaches].sort();
      defaultRole = {
        name: scan.defaultRole.name,
        roles,
        path: scan.defaultRole.paths[roles[0]],
        flags: ['inherited-by-all'],
        ...result,
      };
    }
  }

  const compositeRoles: CompositeRoleFinding[] = [];
  for (const composite of scan.composites) {
    const roles = bySeverity(Object.keys(composite.paths));
    if (roles.length === 0) {
      continue;
    }
    const result = reported([
      [
        composite.type === 'realm' ? 'realm-role-composite' : 'client-role-composite',
        minSeverity(principalSeverity.compositeRole, highest(roles)),
      ],
    ]);
    if (result) {
      compositeRoles.push({
        name: composite.name,
        type: composite.type,
        client: composite.client ?? null,
        roles,
        path: composite.paths[roles[0]],
        holders: composite.holders,
        ...result,
      });
    }
  }

  const bySeverityDesc = <T extends Finding>(records: T[]) =>
    records.sort((a, b) => RANK[b.severity] - RANK[a.severity]);
  const result: RealmResult = {
    ...emptyRealmResult(scan.realm, 'ok'),
    truncated: scan.truncated,
    clientsScanned: scan.clientsScanned,
    users: bySeverityDesc(users),
    groups: bySeverityDesc(groups),
    serviceAccounts: bySeverityDesc(serviceAccounts),
    defaultRole,
    compositeRoles: bySeverityDesc(compositeRoles),
  };
  result.status = allRecords(result).some(({ severity }) => isAtLeast(severity, 'warn')) ? 'findings' : 'ok';
  return result;
}
