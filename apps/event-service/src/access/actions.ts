import { adspId, AuditCategories, AuditSeverities, BuiltInRetentionClasses } from '@abgov/adsp-service-sdk';
import type { AuditAction, AuditSeverity } from '@abgov/adsp-service-sdk';

export const ACCESS_SERVICE_ID = adspId`urn:ads:platform:access-service`;

export const AccessResourceTypes = {
  User: 'user',
  ServiceAccount: 'service-account',
  Realm: 'realm',
  Group: 'group',
  Role: 'role',
  IdentityProvider: 'identity-provider',
  ClientScope: 'client-scope',
} as const;

const securityAction = (
  name: string,
  severity: AuditSeverity,
  description: string,
  resourceType?: string,
): AuditAction => ({
  name,
  version: 1,
  category: AuditCategories.Security,
  severity,
  retentionClass: BuiltInRetentionClasses.Security,
  ...(resourceType && { resourceType }),
  description,
});

export const UserCreatedAuditAction = securityAction(
  'user.created',
  AuditSeverities.Info,
  'A user is created in the tenant realm.',
  AccessResourceTypes.User,
);

export const UserUpdatedAuditAction = securityAction(
  'user.updated',
  AuditSeverities.Info,
  'A user is updated in the tenant realm.',
  AccessResourceTypes.User,
);

export const UserDeletedAuditAction = securityAction(
  'user.deleted',
  AuditSeverities.Critical,
  'A user is deleted from the tenant realm.',
  AccessResourceTypes.User,
);

export const UserRoleAssignedAuditAction = securityAction(
  'user.role-assigned',
  AuditSeverities.Warning,
  'Client roles are assigned to a user.',
  AccessResourceTypes.User,
);

export const UserRoleRemovedAuditAction = securityAction(
  'user.role-removed',
  AuditSeverities.Warning,
  'Client roles are removed from a user.',
  AccessResourceTypes.User,
);

export const ServiceAccountCreatedAuditAction = securityAction(
  'service-account.created',
  AuditSeverities.Warning,
  'A client is created in the tenant realm.',
  AccessResourceTypes.ServiceAccount,
);

export const ServiceAccountCredentialRotatedAuditAction = securityAction(
  'service-account.credential-rotated',
  AuditSeverities.Critical,
  'The secret of a client is regenerated.',
  AccessResourceTypes.ServiceAccount,
);

export const ServiceAccountDeletedAuditAction = securityAction(
  'service-account.deleted',
  AuditSeverities.Critical,
  'A client is deleted from the tenant realm.',
  AccessResourceTypes.ServiceAccount,
);

export const RealmConfigurationChangedAuditAction = securityAction(
  'realm.configuration-changed',
  AuditSeverities.Critical,
  'The configuration of the tenant realm is changed.',
  AccessResourceTypes.Realm,
);

export const UserLoginFailedAuditAction = securityAction(
  'user.login-failed',
  AuditSeverities.Warning,
  'A sign in attempt to the tenant realm fails.',
);

export const UserLoginAuditAction = securityAction(
  'user.login',
  AuditSeverities.Info,
  'A user signs in to the tenant realm.',
  AccessResourceTypes.User,
);

export const UserLogoutAuditAction = securityAction(
  'user.logout',
  AuditSeverities.Info,
  'A user signs out of the tenant realm.',
  AccessResourceTypes.User,
);

export const UserLockedOutTemporarilyAuditAction = securityAction(
  'user.locked-out-temporarily',
  AuditSeverities.Warning,
  'A user is temporarily disabled by brute force protection after repeated failed sign in attempts.',
  AccessResourceTypes.User,
);

export const UserLockedOutPermanentlyAuditAction = securityAction(
  'user.locked-out-permanently',
  AuditSeverities.Warning,
  'A user is permanently disabled by brute force protection after repeated failed sign in attempts.',
  AccessResourceTypes.User,
);

export const UserImpersonatedAuditAction = securityAction(
  'user.impersonated',
  AuditSeverities.Warning,
  'An administrator impersonates a user in the tenant realm.',
  AccessResourceTypes.User,
);

export const UserPasswordChangedAuditAction = securityAction(
  'user.password-changed',
  AuditSeverities.Warning,
  'A user updates or resets their own password.',
  AccessResourceTypes.User,
);

export const UserPasswordResetAuditAction = securityAction(
  'user.password-reset',
  AuditSeverities.Warning,
  'An administrator resets the password of a user.',
  AccessResourceTypes.User,
);

export const ServiceAccountLoginFailedAuditAction = securityAction(
  'service-account.login-failed',
  AuditSeverities.Warning,
  'A client fails to authenticate with its credentials.',
);

export const ServiceAccountUpdatedAuditAction = securityAction(
  'service-account.updated',
  AuditSeverities.Warning,
  'The settings of a client are updated.',
  AccessResourceTypes.ServiceAccount,
);

export const UserGroupAddedAuditAction = securityAction(
  'user.group-added',
  AuditSeverities.Warning,
  'A user is added to a group.',
  AccessResourceTypes.User,
);

export const UserGroupRemovedAuditAction = securityAction(
  'user.group-removed',
  AuditSeverities.Warning,
  'A user is removed from a group.',
  AccessResourceTypes.User,
);

export const GroupCreatedAuditAction = securityAction(
  'group.created',
  AuditSeverities.Info,
  'A group is created in the tenant realm.',
  AccessResourceTypes.Group,
);

export const GroupUpdatedAuditAction = securityAction(
  'group.updated',
  AuditSeverities.Warning,
  'A group is updated in the tenant realm.',
  AccessResourceTypes.Group,
);

export const GroupDeletedAuditAction = securityAction(
  'group.deleted',
  AuditSeverities.Warning,
  'A group is deleted from the tenant realm.',
  AccessResourceTypes.Group,
);

export const RoleCreatedAuditAction = securityAction(
  'role.created',
  AuditSeverities.Info,
  'A realm or client role is created.',
  AccessResourceTypes.Role,
);

export const RoleUpdatedAuditAction = securityAction(
  'role.updated',
  AuditSeverities.Warning,
  'A realm or client role is updated.',
  AccessResourceTypes.Role,
);

export const RoleDeletedAuditAction = securityAction(
  'role.deleted',
  AuditSeverities.Warning,
  'A realm or client role is deleted.',
  AccessResourceTypes.Role,
);

export const IdentityProviderCreatedAuditAction = securityAction(
  'identity-provider.created',
  AuditSeverities.Warning,
  'An identity provider is added to the tenant realm.',
  AccessResourceTypes.IdentityProvider,
);

export const IdentityProviderUpdatedAuditAction = securityAction(
  'identity-provider.updated',
  AuditSeverities.Critical,
  'An identity provider of the tenant realm is updated.',
  AccessResourceTypes.IdentityProvider,
);

export const IdentityProviderDeletedAuditAction = securityAction(
  'identity-provider.deleted',
  AuditSeverities.Critical,
  'An identity provider is removed from the tenant realm.',
  AccessResourceTypes.IdentityProvider,
);

export const AuthenticationConfigurationChangedAuditAction = securityAction(
  'authentication.configuration-changed',
  AuditSeverities.Warning,
  'An authentication flow or its executions are changed in the tenant realm.',
  AccessResourceTypes.Realm,
);

export const ClientScopeChangedAuditAction = securityAction(
  'client-scope.changed',
  AuditSeverities.Warning,
  'A client scope or one of its protocol mappers is created, updated or deleted. The operation is in the metadata.',
  AccessResourceTypes.ClientScope,
);

export const AccessAuditActions: AuditAction[] = [
  UserCreatedAuditAction,
  UserUpdatedAuditAction,
  UserDeletedAuditAction,
  UserRoleAssignedAuditAction,
  UserRoleRemovedAuditAction,
  ServiceAccountCreatedAuditAction,
  ServiceAccountCredentialRotatedAuditAction,
  ServiceAccountDeletedAuditAction,
  RealmConfigurationChangedAuditAction,
  UserLoginFailedAuditAction,
  UserLoginAuditAction,
  UserLogoutAuditAction,
  UserLockedOutTemporarilyAuditAction,
  UserLockedOutPermanentlyAuditAction,
  UserImpersonatedAuditAction,
  UserPasswordChangedAuditAction,
  UserPasswordResetAuditAction,
  ServiceAccountLoginFailedAuditAction,
  ServiceAccountUpdatedAuditAction,
  UserGroupAddedAuditAction,
  UserGroupRemovedAuditAction,
  GroupCreatedAuditAction,
  GroupUpdatedAuditAction,
  GroupDeletedAuditAction,
  RoleCreatedAuditAction,
  RoleUpdatedAuditAction,
  RoleDeletedAuditAction,
  IdentityProviderCreatedAuditAction,
  IdentityProviderUpdatedAuditAction,
  IdentityProviderDeletedAuditAction,
  AuthenticationConfigurationChangedAuditAction,
  ClientScopeChangedAuditAction,
];
