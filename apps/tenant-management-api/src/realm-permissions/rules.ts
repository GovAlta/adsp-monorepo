import { AjvValidationService } from '@core-services/core-common';
import type { Logger } from 'winston';
import * as defaultsFile from './realm-permissions.config.json';

export const REALM_PERMISSIONS_MONITOR_NAMESPACE = 'platform';
export const REALM_PERMISSIONS_MONITOR_NAME = 'realm-permissions-monitor';

export type Severity = 'error' | 'warn' | 'info' | 'ignore';
export type ReportedSeverity = Exclude<Severity, 'ignore'>;

export interface AllowedServiceAccount {
  clientId: string;
  // Realm names, or '*' for every realm.
  realms: string[];
  // realm-management roles the client's service account may hold.
  roles: string[];
}

export interface PrincipalSeverity {
  externalUser: Severity;
  internalUser: Severity;
  serviceAccount: Severity;
  allowedServiceAccount: Severity;
  group: Severity;
  defaultRole: Severity;
  compositeRole: Severity;
}

export interface MonitorChecks {
  defaultRoleAnyManagementRole: Severity;
  unverifiedEmail: Severity;
  disabledUser: Severity;
}

export interface RealmPermissionsRules {
  roleSeverity: Record<string, Severity>;
  unlistedRoleSeverity: Severity;
  principalSeverity: PrincipalSeverity;
  allowedEmailDomains: string[];
  allowSubdomains: boolean;
  allowedServiceAccounts: AllowedServiceAccount[];
  excludedRealms: string[];
  maxClientsPerRealm: number;
  builtInClients: string[];
  checks: MonitorChecks;
}

const severity = { type: 'string', enum: ['error', 'warn', 'info', 'ignore'] };
const severities = (keys: string[]) => ({
  type: 'object',
  properties: Object.fromEntries(keys.map((key) => [key, severity])),
  additionalProperties: false,
});
const names = { type: 'array', items: { type: 'string', minLength: 1 } };

// Every key is optional: the core configuration overrides only the keys it sets.
export const realmPermissionsMonitorSchema = {
  type: 'object',
  properties: {
    roleSeverity: { type: 'object', additionalProperties: severity },
    unlistedRoleSeverity: severity,
    principalSeverity: severities([
      'externalUser',
      'internalUser',
      'serviceAccount',
      'allowedServiceAccount',
      'group',
      'defaultRole',
      'compositeRole',
    ]),
    allowedEmailDomains: names,
    allowSubdomains: { type: 'boolean' },
    allowedServiceAccounts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { clientId: { type: 'string', minLength: 1 }, realms: names, roles: names },
        required: ['clientId', 'realms', 'roles'],
        additionalProperties: false,
      },
    },
    excludedRealms: names,
    maxClientsPerRealm: { type: 'integer', minimum: 1 },
    builtInClients: names,
    checks: severities(['defaultRoleAnyManagementRole', 'unverifiedEmail', 'disabledUser']),
  },
  additionalProperties: false,
};

export const REALM_PERMISSIONS_MONITOR_DEFINITION = {
  configurationSchema: realmPermissionsMonitorSchema,
  description:
    'Rules of the tenant service realm permissions monitor: severity of each realm-management role and principal type, ' +
    'allowed email domains and service accounts, and excluded realms. Keys set here override the bundled defaults.',
};

const file = defaultsFile as unknown as RealmPermissionsRules;
// Only the known keys: a bundled JSON module can also carry a `default` export.
export const DEFAULT_RULES: RealmPermissionsRules = {
  roleSeverity: file.roleSeverity,
  unlistedRoleSeverity: file.unlistedRoleSeverity,
  principalSeverity: file.principalSeverity,
  allowedEmailDomains: file.allowedEmailDomains,
  allowSubdomains: file.allowSubdomains,
  allowedServiceAccounts: file.allowedServiceAccounts,
  excludedRealms: file.excludedRealms,
  maxClientsPerRealm: file.maxClientsPerRealm,
  builtInClients: file.builtInClients,
  checks: file.checks,
};

// Map keys are merged one level, so an override can change one role or principal without restating the rest.
const MERGED_KEYS = ['roleSeverity', 'principalSeverity', 'checks'] as const;

export function mergeRules(
  defaults: RealmPermissionsRules,
  override: Partial<RealmPermissionsRules>,
): RealmPermissionsRules {
  const merged = { ...defaults, ...override };
  for (const key of MERGED_KEYS) {
    if (override[key]) {
      Object.assign(merged, { [key]: { ...defaults[key], ...override[key] } });
    }
  }
  return merged;
}

interface RulesProviderProps {
  logger: Logger;
  readCoreConfiguration: () => Promise<unknown>;
  defaults?: RealmPermissionsRules;
}

const LOG_CONTEXT = { context: 'RealmPermissionsMonitorJob' };

/** Reads the core configuration on every call and merges it over the bundled defaults. */
export function createRulesProvider({
  logger,
  readCoreConfiguration,
  defaults = DEFAULT_RULES,
}: RulesProviderProps): () => Promise<RealmPermissionsRules> {
  const validator = new AjvValidationService(logger);
  validator.setSchema(REALM_PERMISSIONS_MONITOR_NAME, realmPermissionsMonitorSchema);

  return async () => {
    let override: unknown;
    try {
      override = (await readCoreConfiguration()) ?? {};
    } catch (err) {
      logger.error(`REALM-PERMISSIONS-MONITOR Failed to read the rules; using the defaults: ${err}`, LOG_CONTEXT);
      return defaults;
    }

    try {
      validator.validate('realm permissions monitor rules', REALM_PERMISSIONS_MONITOR_NAME, override);
    } catch (err) {
      logger.error(`REALM-PERMISSIONS-MONITOR The rules are invalid; using the defaults: ${err}`, LOG_CONTEXT);
      return defaults;
    }
    return mergeRules(defaults, override as Partial<RealmPermissionsRules>);
  };
}
