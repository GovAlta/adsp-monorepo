import type { AuditAction, AuditRecordDetails, AuditResource } from '@abgov/adsp-service-sdk';
import type { DomainEvent } from '@core-services/core-common';
import { createHash } from 'crypto';
import {
  ACCESS_SERVICE_ID,
  AccessResourceTypes,
  RealmConfigurationChangedAuditAction,
  ServiceAccountCreatedAuditAction,
  ServiceAccountCredentialRotatedAuditAction,
  ServiceAccountDeletedAuditAction,
  ServiceAccountLoginFailedAuditAction,
  ServiceAccountUpdatedAuditAction,
  GroupCreatedAuditAction,
  GroupDeletedAuditAction,
  GroupUpdatedAuditAction,
  IdentityProviderCreatedAuditAction,
  IdentityProviderDeletedAuditAction,
  IdentityProviderUpdatedAuditAction,
  AuthenticationConfigurationChangedAuditAction,
  ClientScopeChangedAuditAction,
  RoleCreatedAuditAction,
  RoleDeletedAuditAction,
  RoleUpdatedAuditAction,
  UserGroupAddedAuditAction,
  UserGroupRemovedAuditAction,
  UserCreatedAuditAction,
  UserDeletedAuditAction,
  UserImpersonatedAuditAction,
  UserLoginAuditAction,
  UserLockedOutPermanentlyAuditAction,
  UserLockedOutTemporarilyAuditAction,
  UserLoginFailedAuditAction,
  UserLogoutAuditAction,
  UserPasswordChangedAuditAction,
  UserPasswordResetAuditAction,
  UserRoleAssignedAuditAction,
  UserRoleRemovedAuditAction,
  UserUpdatedAuditAction,
  UserRegisteredAuditAction,
  UserIdentityLinkedAuditAction,
  UserIdentityUnlinkedAuditAction,
  UserIdentityLinkAddedAuditAction,
  UserIdentityLinkRemovedAuditAction,
  UserCredentialRemovedAuditAction,
  UserCredentialDeletedAuditAction,
  UserEmailChangedAuditAction,
  UserAccountDeletedAuditAction,
  UserPasswordChangeFailedAuditAction,
  UserPasswordResetFailedAuditAction,
  UserLockoutClearedAuditAction,
  RealmLockoutsClearedAuditAction,
  ComponentCreatedAuditAction,
  ComponentUpdatedAuditAction,
  ComponentDeletedAuditAction,
  ClientInitialAccessCreatedAuditAction,
  ClientInitialAccessDeletedAuditAction,
  UserCredentialUpdatedAuditAction,
  UserIdentityLinkOverriddenAuditAction,
  UserIdentityFirstLoginAuditAction,
  UserIdentityAccountLinkedAuditAction,
  UserImpersonationFailedAuditAction,
  UserLogoutFailedAuditAction,
  UserTokenExchangedAuditAction,
  UserTokenExchangeFailedAuditAction,
  ServiceAccountRegisteredAuditAction,
  ServiceAccountRegistrationUpdatedAuditAction,
  ServiceAccountRegistrationDeletedAuditAction,
  UserProfileUpdatedAuditAction,
  UserEmailVerifiedAuditAction,
  UserProfileVerifiedAuditAction,
  UserPasswordResetRequestedAuditAction,
  UserRequiredActionsExecutedAuditAction,
  UserConsentGrantedAuditAction,
  UserConsentUpdatedAuditAction,
  UserConsentRevokedAuditAction,
  UserSessionDeletedAuditAction,
  UserOrganizationInvitationAcceptedAuditAction,
  SessionDeletedAuditAction,
  UserSessionsTerminatedAuditAction,
  UserActionsEmailSentAuditAction,
  RealmSessionsTerminatedAuditAction,
} from './actions';

/** Keycloak admin event as forwarded by the adsp-event-listener; the event name is `${operationType}-${resourceType}`. */
export interface AccessAdminEventPayload {
  realmId: string;
  operationType: string;
  resourceType: string;
  resourcePath?: string | null;
  /** JSON of the affected Keycloak representation; may contain PII or, for client secrets, credentials. */
  representation?: string | null;
  authDetails: {
    userId: string;
    realmId?: string;
    realmName?: string;
    clientId?: string;
  };
  error?: string | null;
}

/** Keycloak user event as forwarded by the adsp-event-listener; the event name is the Keycloak event type. */
export interface AccessUserEventPayload {
  id: string;
  type: string;
  realmId: string;
  error?: string | null;
  userId?: string | null;
  clientId?: string | null;
  sessionId?: string | null;
  details?: Record<string, unknown> | null;
}

export interface AccessAuditRecord {
  action: AuditAction;
  details: AuditRecordDetails;
}

interface AdminRecordContent {
  resource: AuditResource;
  metadata?: Record<string, unknown>;
}

interface AdminRule {
  action: AuditAction;
  /** Matched against the resource path without its leading slash. */
  path: RegExp;
  /** Returns undefined when the event does not represent an audited change. */
  describe: (path: RegExpMatchArray, payload: AccessAdminEventPayload) => AdminRecordContent | undefined;
}

type UserEventRule = (payload: AccessUserEventPayload) => AccessAuditRecord | undefined;

const USER_PATH = /^users\/([^/]+)$/;
const CLIENT_ROLE_MAPPING_PATH = /^users\/([^/]+)\/role-mappings\/clients\/([^/]+)$/;
const REALM_ROLE_MAPPING_PATH = /^users\/([^/]+)\/role-mappings\/realm$/;
const RESET_PASSWORD_PATH = /^users\/([^/]+)\/reset-password$/;
const CLIENT_PATH = /^clients\/([^/]+)$/;
const CLIENT_SECRET_PATH = /^clients\/([^/]+)\/client-secret$/;
const GROUP_PATH = /^groups\/(?:[^/]+\/children\/)?([^/]+)$/;
const GROUP_MEMBERSHIP_PATH = /^users\/([^/]+)\/groups\/([^/]+)$/;
const ROLE_PATH = /^(?:roles|roles-by-id|clients\/([^/]+)\/roles)\/([^/]+)$/;
const IDENTITY_PROVIDER_PATH = /^identity-provider\/instances\/([^/]+)$/;
const AUTHENTICATION_PATH = /^authentication\/.+$/;
const CLIENT_SCOPE_PATH = /^client-scopes\/([^/]+)(?:\/.*)?$/;
const FEDERATED_IDENTITY_PATH = /^users\/([^/]+)\/federated-identity\/([^/]+)$/;
const USER_CREDENTIAL_PATH = /^users\/([^/]+)\/credentials\/([^/]+)$/;
const USER_BRUTE_FORCE_PATH = /^attack-detection\/brute-force\/users\/([^/]+)$/;
const REALM_BRUTE_FORCE_PATH = /^attack-detection\/brute-force\/users$/;
const SESSION_PATH = /^sessions\/([^/]+)$/;
const USER_LOGOUT_PATH = /^users\/([^/]+)\/logout$/;
const USER_ACTIONS_EMAIL_PATH = /^users\/([^/]+)\/execute-actions-email$/;
const REALM_LOGOUT_ALL_PATH = /^logout-all$/;
const COMPONENT_PATH = /^components\/([^/]+)$/;
const CLIENT_INITIAL_ACCESS_PATH = /^clients-initial-access(?:\/([^/]+))?$/;
const ANY_PATH = /^.*$/;

// Keycloak copies representations from the admin request, including PII; only named fields are read from them.
function parseRepresentation({ representation }: AccessAdminEventPayload): unknown {
  try {
    return typeof representation === 'string' ? JSON.parse(representation) : undefined;
  } catch {
    return undefined;
  }
}

function stringField(value: unknown, key: string): string | undefined {
  const field = value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
  return typeof field === 'string' && field ? field : undefined;
}

const describeUser: AdminRule['describe'] = ([, userId], payload) => ({
  resource: {
    type: AccessResourceTypes.User,
    id: userId,
    name: stringField(parseRepresentation(payload), 'username'),
  },
});

function roleNames(payload: AccessAdminEventPayload): string[] {
  const representation = parseRepresentation(payload);
  return Array.isArray(representation)
    ? representation.map((role) => stringField(role, 'name')).filter((name) => !!name)
    : [];
}

const describeClientRoleMapping: AdminRule['describe'] = ([, userId, clientId], payload) => {
  const roles = roleNames(payload);
  return roles.length
    ? { resource: { type: AccessResourceTypes.User, id: userId }, metadata: { roles, clientId } }
    : undefined;
};

const describeRealmRoleMapping: AdminRule['describe'] = ([, userId], payload) => {
  const roles = roleNames(payload);
  return roles.length ? { resource: { type: AccessResourceTypes.User, id: userId }, metadata: { roles } } : undefined;
};

// The representation of a password reset holds the new credential, so it is never read.
const describeUserOnly: AdminRule['describe'] = ([, userId]) => ({
  resource: { type: AccessResourceTypes.User, id: userId },
});

const describeClient: AdminRule['describe'] = ([, clientUuid], payload) => ({
  resource: {
    type: AccessResourceTypes.ServiceAccount,
    id: clientUuid,
    name: stringField(parseRepresentation(payload), 'clientId'),
  },
});

// The representation of a regenerated secret can contain the new secret, so it is never read.
const describeClientSecret: AdminRule['describe'] = ([, clientUuid]) => ({
  resource: { type: AccessResourceTypes.ServiceAccount, id: clientUuid },
});

const describeRealm: AdminRule['describe'] = (_path, { realmId }) => ({
  resource: { type: AccessResourceTypes.Realm, id: realmId },
});

const describeGroup: AdminRule['describe'] = ([, groupId], payload) => ({
  resource: {
    type: AccessResourceTypes.Group,
    id: groupId,
    name: stringField(parseRepresentation(payload), 'name'),
  },
});

const describeGroupMembership: AdminRule['describe'] = ([, userId, groupId]) => ({
  resource: { type: AccessResourceTypes.User, id: userId },
  metadata: { groupId },
});

const describeRole: AdminRule['describe'] = ([, clientUuid, roleId], payload) => ({
  resource: {
    type: AccessResourceTypes.Role,
    id: roleId,
    name: stringField(parseRepresentation(payload), 'name'),
  },
  metadata: { clientId: clientUuid },
});

// The representation of an identity provider holds its client secret, so it is never read.
const describeIdentityProvider: AdminRule['describe'] = ([, alias]) => ({
  resource: { type: AccessResourceTypes.IdentityProvider, id: alias },
});

// Protocol mapper representations can hold claim configuration, so only the scope ID is recorded.
const describeClientScope: AdminRule['describe'] = ([, scopeId]) => ({
  resource: { type: AccessResourceTypes.ClientScope, id: scopeId },
});

const describeFederatedIdentity: AdminRule['describe'] = ([, userId, identityProvider]) => ({
  resource: { type: AccessResourceTypes.User, id: userId },
  metadata: { identityProvider },
});

const describeUserCredential: AdminRule['describe'] = ([, userId, credentialId]) => ({
  resource: { type: AccessResourceTypes.User, id: userId },
  metadata: { credentialId },
});

// Component configuration can hold private keys and credentials, so only the name is read.
const describeComponent: AdminRule['describe'] = ([, componentId], payload) => ({
  resource: {
    type: AccessResourceTypes.Component,
    id: componentId,
    name: stringField(parseRepresentation(payload), 'name'),
  },
});

// The representation of a client registration token is the token itself, so it is never read.
const describeClientInitialAccess: AdminRule['describe'] = ([, id], { realmId }) => ({
  resource: { type: AccessResourceTypes.ClientInitialAccess, id: id || realmId },
});

const describeSession: AdminRule['describe'] = ([, sessionId]) => ({
  resource: { type: AccessResourceTypes.Session, id: sessionId },
});

const adminRules = (
  resourceType: string,
  path: RegExp,
  describe: AdminRule['describe'],
  actions: { CREATE?: AuditAction; UPDATE?: AuditAction; DELETE?: AuditAction },
): [string, AdminRule][] =>
  Object.entries(actions).map(([operation, action]) => [`${operation}-${resourceType}`, { action, path, describe }]);

const AUTHENTICATION_RESOURCE_TYPES = ['AUTH_FLOW', 'AUTH_EXECUTION_FLOW', 'AUTH_EXECUTION', 'AUTHENTICATOR_CONFIG'];

const ADMIN_RULE_ENTRIES: [string, AdminRule][] = [
  ['CREATE-USER', { action: UserCreatedAuditAction, path: USER_PATH, describe: describeUser }],
  ['UPDATE-USER', { action: UserUpdatedAuditAction, path: USER_PATH, describe: describeUser }],
  ['DELETE-USER', { action: UserDeletedAuditAction, path: USER_PATH, describe: describeUser }],
  [
    'CREATE-USER',
    { action: UserIdentityLinkAddedAuditAction, path: FEDERATED_IDENTITY_PATH, describe: describeFederatedIdentity },
  ],
  [
    'DELETE-USER',
    { action: UserIdentityLinkRemovedAuditAction, path: FEDERATED_IDENTITY_PATH, describe: describeFederatedIdentity },
  ],
  [
    'ACTION-USER',
    { action: UserCredentialDeletedAuditAction, path: USER_CREDENTIAL_PATH, describe: describeUserCredential },
  ],
  [
    'DELETE-USER_LOGIN_FAILURE',
    { action: UserLockoutClearedAuditAction, path: USER_BRUTE_FORCE_PATH, describe: describeUserOnly },
  ],
  [
    'DELETE-USER_LOGIN_FAILURE',
    { action: RealmLockoutsClearedAuditAction, path: REALM_BRUTE_FORCE_PATH, describe: describeRealm },
  ],
  ...adminRules('COMPONENT', COMPONENT_PATH, describeComponent, {
    CREATE: ComponentCreatedAuditAction,
    UPDATE: ComponentUpdatedAuditAction,
    DELETE: ComponentDeletedAuditAction,
  }),
  ...adminRules('CLIENT_INITIAL_ACCESS_MODEL', CLIENT_INITIAL_ACCESS_PATH, describeClientInitialAccess, {
    CREATE: ClientInitialAccessCreatedAuditAction,
    DELETE: ClientInitialAccessDeletedAuditAction,
  }),
  ['DELETE-USER_SESSION', { action: SessionDeletedAuditAction, path: SESSION_PATH, describe: describeSession }],
  ['ACTION-USER', { action: UserSessionsTerminatedAuditAction, path: USER_LOGOUT_PATH, describe: describeUserOnly }],
  [
    'ACTION-USER',
    { action: UserActionsEmailSentAuditAction, path: USER_ACTIONS_EMAIL_PATH, describe: describeUserOnly },
  ],
  [
    'ACTION-REALM',
    { action: RealmSessionsTerminatedAuditAction, path: REALM_LOGOUT_ALL_PATH, describe: describeRealm },
  ],
  [
    'CREATE-CLIENT_ROLE_MAPPING',
    { action: UserRoleAssignedAuditAction, path: CLIENT_ROLE_MAPPING_PATH, describe: describeClientRoleMapping },
  ],
  [
    'DELETE-CLIENT_ROLE_MAPPING',
    { action: UserRoleRemovedAuditAction, path: CLIENT_ROLE_MAPPING_PATH, describe: describeClientRoleMapping },
  ],
  [
    'CREATE-REALM_ROLE_MAPPING',
    { action: UserRoleAssignedAuditAction, path: REALM_ROLE_MAPPING_PATH, describe: describeRealmRoleMapping },
  ],
  [
    'DELETE-REALM_ROLE_MAPPING',
    { action: UserRoleRemovedAuditAction, path: REALM_ROLE_MAPPING_PATH, describe: describeRealmRoleMapping },
  ],
  ['ACTION-USER', { action: UserPasswordResetAuditAction, path: RESET_PASSWORD_PATH, describe: describeUserOnly }],
  ['CREATE-CLIENT', { action: ServiceAccountCreatedAuditAction, path: CLIENT_PATH, describe: describeClient }],
  ['DELETE-CLIENT', { action: ServiceAccountDeletedAuditAction, path: CLIENT_PATH, describe: describeClient }],
  [
    'ACTION-CLIENT',
    { action: ServiceAccountCredentialRotatedAuditAction, path: CLIENT_SECRET_PATH, describe: describeClientSecret },
  ],
  ['UPDATE-CLIENT', { action: ServiceAccountUpdatedAuditAction, path: CLIENT_PATH, describe: describeClient }],
  ['UPDATE-REALM', { action: RealmConfigurationChangedAuditAction, path: ANY_PATH, describe: describeRealm }],
  ...adminRules('GROUP', GROUP_PATH, describeGroup, {
    CREATE: GroupCreatedAuditAction,
    UPDATE: GroupUpdatedAuditAction,
    DELETE: GroupDeletedAuditAction,
  }),
  ...adminRules('GROUP_MEMBERSHIP', GROUP_MEMBERSHIP_PATH, describeGroupMembership, {
    CREATE: UserGroupAddedAuditAction,
    DELETE: UserGroupRemovedAuditAction,
  }),
  ...['REALM_ROLE', 'CLIENT_ROLE'].flatMap((resourceType) =>
    adminRules(resourceType, ROLE_PATH, describeRole, {
      CREATE: RoleCreatedAuditAction,
      UPDATE: RoleUpdatedAuditAction,
      DELETE: RoleDeletedAuditAction,
    }),
  ),
  ...adminRules('IDENTITY_PROVIDER', IDENTITY_PROVIDER_PATH, describeIdentityProvider, {
    CREATE: IdentityProviderCreatedAuditAction,
    UPDATE: IdentityProviderUpdatedAuditAction,
    DELETE: IdentityProviderDeletedAuditAction,
  }),
  ...['CLIENT_SCOPE', 'PROTOCOL_MAPPER'].flatMap((resourceType) =>
    adminRules(resourceType, CLIENT_SCOPE_PATH, describeClientScope, {
      CREATE: ClientScopeChangedAuditAction,
      UPDATE: ClientScopeChangedAuditAction,
      DELETE: ClientScopeChangedAuditAction,
    }),
  ),
  ...AUTHENTICATION_RESOURCE_TYPES.flatMap((resourceType) =>
    adminRules(resourceType, AUTHENTICATION_PATH, describeRealm, {
      CREATE: AuthenticationConfigurationChangedAuditAction,
      UPDATE: AuthenticationConfigurationChangedAuditAction,
      DELETE: AuthenticationConfigurationChangedAuditAction,
    }),
  ),
];

const ADMIN_RULES = ADMIN_RULE_ENTRIES.reduce((rules, [name, rule]) => {
  rules.set(name, [...(rules.get(name) || []), rule]);
  return rules;
}, new Map<string, AdminRule[]>());

// Keycloak limits usernames and client IDs to 255 characters, but failed logins carry whatever the caller typed.
const MAX_SUBMITTED_LENGTH = 255;
const UNKNOWN_ACTOR_ID = 'unknown';

const bounded = (value: string | null | undefined) => (value ? value.slice(0, MAX_SUBMITTED_LENGTH) : undefined);

// Only the attempted username is read from login details; other details can include credentials. The username is
// never the actor ID, since anyone can submit it and the ID is indexed by the audit service.
const toLoginFailedRecord: UserEventRule = ({ id, realmId, userId, clientId, sessionId, error, details }) => ({
  action: UserLoginFailedAuditAction,
  details: {
    eventId: id,
    status: 'failure',
    actor: { id: userId || UNKNOWN_ACTOR_ID, type: 'user', name: bounded(stringField(details, 'username')) },
    resource: userId ? { type: AccessResourceTypes.User, id: userId } : undefined,
    sessionId: sessionId || undefined,
    metadata: {
      realm: realmId,
      clientId: bounded(clientId),
      reason: error,
      identityProvider: bounded(stringField(details, 'identity_provider')),
    },
  },
});

// A failed password update is by the user itself, so the user is the actor when Keycloak knows it; no details are read.
const toPasswordFailedRecord =
  (action: AuditAction): UserEventRule =>
  ({ id, realmId, userId, clientId, sessionId, error }) => ({
    action,
    details: {
      eventId: id,
      status: 'failure',
      actor: { id: userId || UNKNOWN_ACTOR_ID, type: 'user' },
      resource: userId ? { type: AccessResourceTypes.User, id: userId } : undefined,
      sessionId: sessionId || undefined,
      metadata: { realm: realmId, clientId: bounded(clientId), reason: error },
    },
  });

// Successful user events carry the user ID; only the client and session are read, never the details, except the
// identity provider alias of identity link events.
const toUserEventRule =
  (action: AuditAction, { identityProvider = false } = {}): UserEventRule =>
  ({ id, realmId, userId, clientId, sessionId, details }) =>
    userId
      ? {
          action,
          details: {
            eventId: id,
            status: 'success',
            actor: { id: userId, type: 'user' },
            resource: { type: AccessResourceTypes.User, id: userId },
            sessionId: sessionId || undefined,
            metadata: {
              realm: realmId,
              clientId: bounded(clientId),
              ...(identityProvider && { identityProvider: bounded(stringField(details, 'identity_provider')) }),
            },
          },
        }
      : undefined;

// Failures of events that need an authenticated caller, or that anyone can trigger with a stale reset link, are
// recorded only when Keycloak knows the user, since otherwise anyone could flood the audit log with unattributable
// records. No details are read.
const toUserFailureRecord =
  (action: AuditAction): UserEventRule =>
  ({ id, realmId, userId, clientId, sessionId, error }) =>
    userId
      ? {
          action,
          details: {
            eventId: id,
            status: 'failure',
            actor: { id: userId, type: 'user' },
            resource: { type: AccessResourceTypes.User, id: userId },
            sessionId: sessionId || undefined,
            metadata: { realm: realmId, clientId: bounded(clientId), reason: error },
          },
        }
      : undefined;

// Dynamic client registration events identify the client by its client ID, a bounded name that is also the resource ID;
// the registering user is unknown when a registration token is used.
const toClientRegistrationRecord =
  (action: AuditAction): UserEventRule =>
  ({ id, realmId, userId, clientId, sessionId }) =>
    clientId
      ? {
          action,
          details: {
            eventId: id,
            status: 'success',
            actor: { id: userId || UNKNOWN_ACTOR_ID, type: userId ? 'user' : 'service' },
            resource: {
              type: AccessResourceTypes.ServiceAccount,
              id: bounded(clientId),
              name: bounded(clientId),
            },
            sessionId: sessionId || undefined,
            metadata: { realm: realmId },
          },
        }
      : undefined;

// The client ID of a failed client login is whatever the caller submitted, so it is a bounded name, never the actor ID.
const toServiceAccountLoginFailedRecord: UserEventRule = ({ id, realmId, clientId, sessionId, error }) => ({
  action: ServiceAccountLoginFailedAuditAction,
  details: {
    eventId: id,
    status: 'failure',
    actor: { id: UNKNOWN_ACTOR_ID, type: 'service', name: bounded(clientId) },
    sessionId: sessionId || undefined,
    metadata: { realm: realmId, reason: error },
  },
});

// Keycloak records the impersonator by username only, so it is the actor name; the impersonated user is the resource.
const toImpersonatedRecord: UserEventRule = ({ id, realmId, userId, clientId, sessionId, details }) =>
  userId
    ? {
        action: UserImpersonatedAuditAction,
        details: {
          eventId: id,
          status: 'success',
          actor: { id: UNKNOWN_ACTOR_ID, type: 'user', name: bounded(stringField(details, 'impersonator')) },
          resource: { type: AccessResourceTypes.User, id: userId },
          sessionId: sessionId || undefined,
          metadata: {
            realm: realmId,
            clientId: bounded(clientId),
            impersonatorRealm: bounded(stringField(details, 'impersonator_realm')),
          },
        },
      }
    : undefined;

const USER_EVENT_RULES = new Map<string, UserEventRule>([
  ['LOGIN_ERROR', toLoginFailedRecord],
  ['IDENTITY_PROVIDER_LOGIN_ERROR', toLoginFailedRecord],
  ['IDENTITY_PROVIDER_RESPONSE_ERROR', toLoginFailedRecord],
  ['LOGIN', toUserEventRule(UserLoginAuditAction)],
  ['LOGOUT', toUserEventRule(UserLogoutAuditAction)],
  ['USER_DISABLED_BY_TEMPORARY_LOCKOUT', toUserEventRule(UserLockedOutTemporarilyAuditAction)],
  ['USER_DISABLED_BY_PERMANENT_LOCKOUT', toUserEventRule(UserLockedOutPermanentlyAuditAction)],
  ['IMPERSONATE', toImpersonatedRecord],
  ['UPDATE_PASSWORD', toUserEventRule(UserPasswordChangedAuditAction)],
  ['RESET_PASSWORD', toUserEventRule(UserPasswordChangedAuditAction)],
  ['UPDATE_PASSWORD_ERROR', toPasswordFailedRecord(UserPasswordChangeFailedAuditAction)],
  ['RESET_PASSWORD_ERROR', toUserFailureRecord(UserPasswordResetFailedAuditAction)],
  ['REGISTER', toUserEventRule(UserRegisteredAuditAction)],
  ['FEDERATED_IDENTITY_LINK', toUserEventRule(UserIdentityLinkedAuditAction, { identityProvider: true })],
  ['REMOVE_FEDERATED_IDENTITY', toUserEventRule(UserIdentityUnlinkedAuditAction, { identityProvider: true })],
  ['REMOVE_CREDENTIAL', toUserEventRule(UserCredentialRemovedAuditAction)],
  ['UPDATE_EMAIL', toUserEventRule(UserEmailChangedAuditAction)],
  ['DELETE_ACCOUNT', toUserEventRule(UserAccountDeletedAuditAction)],
  ['UPDATE_CREDENTIAL', toUserEventRule(UserCredentialUpdatedAuditAction)],
  [
    'FEDERATED_IDENTITY_OVERRIDE_LINK',
    toUserEventRule(UserIdentityLinkOverriddenAuditAction, { identityProvider: true }),
  ],
  ['IDENTITY_PROVIDER_FIRST_LOGIN', toUserEventRule(UserIdentityFirstLoginAuditAction, { identityProvider: true })],
  ['IDENTITY_PROVIDER_LINK_ACCOUNT', toUserEventRule(UserIdentityAccountLinkedAuditAction, { identityProvider: true })],
  ['IMPERSONATE_ERROR', toUserFailureRecord(UserImpersonationFailedAuditAction)],
  ['LOGOUT_ERROR', toUserFailureRecord(UserLogoutFailedAuditAction)],
  ['TOKEN_EXCHANGE', toUserEventRule(UserTokenExchangedAuditAction)],
  ['TOKEN_EXCHANGE_ERROR', toUserFailureRecord(UserTokenExchangeFailedAuditAction)],
  ['CLIENT_REGISTER', toClientRegistrationRecord(ServiceAccountRegisteredAuditAction)],
  ['CLIENT_UPDATE', toClientRegistrationRecord(ServiceAccountRegistrationUpdatedAuditAction)],
  ['CLIENT_DELETE', toClientRegistrationRecord(ServiceAccountRegistrationDeletedAuditAction)],
  ['UPDATE_PROFILE', toUserEventRule(UserProfileUpdatedAuditAction)],
  ['VERIFY_EMAIL', toUserEventRule(UserEmailVerifiedAuditAction)],
  ['VERIFY_PROFILE', toUserEventRule(UserProfileVerifiedAuditAction)],
  ['SEND_RESET_PASSWORD', toUserEventRule(UserPasswordResetRequestedAuditAction)],
  ['EXECUTE_ACTIONS', toUserEventRule(UserRequiredActionsExecutedAuditAction)],
  ['GRANT_CONSENT', toUserEventRule(UserConsentGrantedAuditAction)],
  ['UPDATE_CONSENT', toUserEventRule(UserConsentUpdatedAuditAction)],
  ['REVOKE_GRANT', toUserEventRule(UserConsentRevokedAuditAction)],
  ['USER_SESSION_DELETED', toUserEventRule(UserSessionDeletedAuditAction)],
  ['INVITE_ORG', toUserEventRule(UserOrganizationInvitationAcceptedAuditAction)],
  ['CLIENT_LOGIN_ERROR', toServiceAccountLoginFailedRecord],
]);

const isString = (value: unknown): value is string => typeof value === 'string' && !!value;

function isAdminEventPayload(payload: unknown): payload is AccessAdminEventPayload {
  const { realmId, operationType, resourceType, resourcePath, authDetails } = (payload ||
    {}) as Partial<AccessAdminEventPayload>;
  return (
    isString(realmId) &&
    isString(operationType) &&
    isString(resourceType) &&
    (resourcePath === undefined || resourcePath === null || typeof resourcePath === 'string') &&
    isString(authDetails?.userId)
  );
}

function isUserEventPayload(payload: unknown): payload is AccessUserEventPayload {
  const { id, realmId } = (payload || {}) as Partial<AccessUserEventPayload>;
  return isString(id) && isString(realmId);
}

// Admin events carry no event ID, so a name-based UUID (RFC 9562 v8 from SHA-256) makes redelivered events idempotent.
// The recorded content is part of the name, so distinct changes in the same millisecond, such as two role grants, differ.
function toAdminEventId(
  event: DomainEvent,
  resourcePath: string,
  actorId: string,
  content: AdminRecordContent,
): string {
  const hash = createHash('sha256')
    .update(
      [event.tenantId, event.name, event.timestamp.toISOString(), resourcePath, actorId, JSON.stringify(content)].join(
        '|',
      ),
    )
    .digest('hex');
  const variant = ((parseInt(hash.substring(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return [
    hash.substring(0, 8),
    hash.substring(8, 12),
    `8${hash.substring(13, 16)}`,
    `${variant}${hash.substring(18, 20)}`,
    hash.substring(20, 32),
  ].join('-');
}

function toAdminRecord(event: DomainEvent, rules: AdminRule[]): AccessAuditRecord | undefined {
  const payload = event.payload;
  if (!isAdminEventPayload(payload)) {
    return undefined;
  }

  const resourcePath = (payload.resourcePath || '').replace(/^\//, '');
  for (const rule of rules) {
    const path = resourcePath.match(rule.path);
    const content = path && rule.describe(path, payload);
    if (content) {
      return toAdminAuditRecord(event, payload, rule, resourcePath, content);
    }
  }
  return undefined;
}

function toAdminAuditRecord(
  event: DomainEvent,
  payload: AccessAdminEventPayload,
  rule: AdminRule,
  resourcePath: string,
  content: AdminRecordContent,
): AccessAuditRecord {
  const { userId, realmName, realmId: actorRealmId } = payload.authDetails;
  return {
    action: rule.action,
    details: {
      eventId: toAdminEventId(event, resourcePath, userId, content),
      actor: { id: userId, type: 'user' },
      resource: content.resource,
      metadata: {
        realm: payload.realmId,
        operationType: payload.operationType,
        resourcePath: resourcePath || undefined,
        actorRealm: realmName || actorRealmId,
        ...content.metadata,
      },
    },
  };
}

function toRecord(event: DomainEvent): AccessAuditRecord | undefined {
  const adminRule = ADMIN_RULES.get(event.name);
  if (adminRule) {
    return toAdminRecord(event, adminRule);
  }
  const userRule = USER_EVENT_RULES.get(event.name);
  return userRule && isUserEventPayload(event.payload) ? userRule(event.payload) : undefined;
}

function isTenantAccessEvent(event: DomainEvent): boolean {
  return (
    event.namespace === ACCESS_SERVICE_ID.service &&
    !!event.tenantId &&
    event.timestamp instanceof Date &&
    !isNaN(event.timestamp.getTime())
  );
}

/**
 * Converts an access service (Keycloak) domain event into the audit record of the affected tenant.
 * Returns undefined for events that are not audited and for malformed events.
 */
export function toAccessAuditRecord(event: DomainEvent): AccessAuditRecord | undefined {
  const record = isTenantAccessEvent(event) ? toRecord(event) : undefined;
  return (
    record && {
      action: record.action,
      details: {
        ...record.details,
        tenantId: event.tenantId,
        occurredAt: event.timestamp,
        correlationId: event.correlationId || undefined,
      },
    }
  );
}
