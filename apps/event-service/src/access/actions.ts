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
  Component: 'component',
  ClientInitialAccess: 'client-initial-access',
  Session: 'session',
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

export const UserRegisteredAuditAction = securityAction(
  'user.registered',
  AuditSeverities.Info,
  'A user registers themselves in the tenant realm.',
  AccessResourceTypes.User,
);

export const UserIdentityLinkedAuditAction = securityAction(
  'user.identity-linked',
  AuditSeverities.Warning,
  'A user links an identity provider account to their own account.',
  AccessResourceTypes.User,
);

export const UserIdentityUnlinkedAuditAction = securityAction(
  'user.identity-unlinked',
  AuditSeverities.Warning,
  'A user unlinks an identity provider account from their own account.',
  AccessResourceTypes.User,
);

export const UserIdentityLinkAddedAuditAction = securityAction(
  'user.identity-link-added',
  AuditSeverities.Warning,
  'An administrator links an identity provider account to a user.',
  AccessResourceTypes.User,
);

export const UserIdentityLinkRemovedAuditAction = securityAction(
  'user.identity-link-removed',
  AuditSeverities.Warning,
  'An administrator unlinks an identity provider account from a user.',
  AccessResourceTypes.User,
);

export const UserCredentialRemovedAuditAction = securityAction(
  'user.credential-removed',
  AuditSeverities.Warning,
  'A user removes one of their own credentials, such as an authenticator.',
  AccessResourceTypes.User,
);

export const UserCredentialDeletedAuditAction = securityAction(
  'user.credential-deleted',
  AuditSeverities.Warning,
  'An administrator deletes a credential of a user.',
  AccessResourceTypes.User,
);

export const UserEmailChangedAuditAction = securityAction(
  'user.email-changed',
  AuditSeverities.Warning,
  'A user changes their email address.',
  AccessResourceTypes.User,
);

export const UserAccountDeletedAuditAction = securityAction(
  'user.account-deleted',
  AuditSeverities.Critical,
  'A user deletes their own account.',
  AccessResourceTypes.User,
);

export const UserPasswordChangeFailedAuditAction = securityAction(
  'user.password-change-failed',
  AuditSeverities.Warning,
  'An attempt to update the password of a user fails.',
);

export const UserPasswordResetFailedAuditAction = securityAction(
  'user.password-reset-failed',
  AuditSeverities.Warning,
  'An attempt to reset the password of a user fails.',
);

export const UserLockoutClearedAuditAction = securityAction(
  'user.lockout-cleared',
  AuditSeverities.Warning,
  'An administrator clears the brute force lockout of a user.',
  AccessResourceTypes.User,
);

export const RealmLockoutsClearedAuditAction = securityAction(
  'realm.lockouts-cleared',
  AuditSeverities.Warning,
  'An administrator clears the brute force lockouts of all users in the tenant realm.',
  AccessResourceTypes.Realm,
);

export const ComponentCreatedAuditAction = securityAction(
  'component.created',
  AuditSeverities.Critical,
  'A realm component, such as a key provider, user federation or client registration policy, is created.',
  AccessResourceTypes.Component,
);

export const ComponentUpdatedAuditAction = securityAction(
  'component.updated',
  AuditSeverities.Critical,
  'A realm component, such as a key provider, user federation or client registration policy, is updated.',
  AccessResourceTypes.Component,
);

export const ComponentDeletedAuditAction = securityAction(
  'component.deleted',
  AuditSeverities.Critical,
  'A realm component, such as a key provider, user federation or client registration policy, is deleted.',
  AccessResourceTypes.Component,
);

export const ClientInitialAccessCreatedAuditAction = securityAction(
  'client-initial-access.created',
  AuditSeverities.Warning,
  'A client registration token is created.',
  AccessResourceTypes.ClientInitialAccess,
);

export const ClientInitialAccessDeletedAuditAction = securityAction(
  'client-initial-access.deleted',
  AuditSeverities.Warning,
  'A client registration token is deleted.',
  AccessResourceTypes.ClientInitialAccess,
);

export const UserCredentialUpdatedAuditAction = securityAction(
  'user.credential-updated',
  AuditSeverities.Warning,
  'A user adds or updates one of their own credentials, such as an authenticator.',
  AccessResourceTypes.User,
);

export const UserIdentityLinkOverriddenAuditAction = securityAction(
  'user.identity-link-overridden',
  AuditSeverities.Critical,
  'An existing identity provider link of a user is overridden by another account.',
  AccessResourceTypes.User,
);

export const UserIdentityFirstLoginAuditAction = securityAction(
  'user.identity-first-login',
  AuditSeverities.Info,
  'A user signs in through an identity provider for the first time.',
  AccessResourceTypes.User,
);

export const UserIdentityAccountLinkedAuditAction = securityAction(
  'user.identity-account-linked',
  AuditSeverities.Warning,
  'An identity provider account is linked to an existing user while signing in.',
  AccessResourceTypes.User,
);

export const UserImpersonationFailedAuditAction = securityAction(
  'user.impersonation-failed',
  AuditSeverities.Warning,
  'An attempt to impersonate a user fails.',
  AccessResourceTypes.User,
);

export const UserLogoutFailedAuditAction = securityAction(
  'user.logout-failed',
  AuditSeverities.Warning,
  'An attempt to sign a user out fails.',
  AccessResourceTypes.User,
);

export const UserTokenExchangedAuditAction = securityAction(
  'user.token-exchanged',
  AuditSeverities.Warning,
  'A token is exchanged for another token on behalf of a user.',
  AccessResourceTypes.User,
);

export const UserTokenExchangeFailedAuditAction = securityAction(
  'user.token-exchange-failed',
  AuditSeverities.Warning,
  'An attempt to exchange a token on behalf of a user fails.',
  AccessResourceTypes.User,
);

export const ServiceAccountRegisteredAuditAction = securityAction(
  'service-account.registered',
  AuditSeverities.Warning,
  'A client is registered through the dynamic client registration endpoint.',
  AccessResourceTypes.ServiceAccount,
);

export const ServiceAccountRegistrationUpdatedAuditAction = securityAction(
  'service-account.registration-updated',
  AuditSeverities.Warning,
  'A client is updated through the dynamic client registration endpoint.',
  AccessResourceTypes.ServiceAccount,
);

export const ServiceAccountRegistrationDeletedAuditAction = securityAction(
  'service-account.registration-deleted',
  AuditSeverities.Critical,
  'A client is deleted through the dynamic client registration endpoint.',
  AccessResourceTypes.ServiceAccount,
);

export const UserProfileUpdatedAuditAction = securityAction(
  'user.profile-updated',
  AuditSeverities.Info,
  'A user updates their own profile.',
  AccessResourceTypes.User,
);

export const UserEmailVerifiedAuditAction = securityAction(
  'user.email-verified',
  AuditSeverities.Info,
  'A user verifies their email address.',
  AccessResourceTypes.User,
);

export const UserProfileVerifiedAuditAction = securityAction(
  'user.profile-verified',
  AuditSeverities.Info,
  'A user verifies their profile.',
  AccessResourceTypes.User,
);

export const UserPasswordResetRequestedAuditAction = securityAction(
  'user.password-reset-requested',
  AuditSeverities.Info,
  'A password reset email is sent to a user.',
  AccessResourceTypes.User,
);

export const UserRequiredActionsExecutedAuditAction = securityAction(
  'user.required-actions-executed',
  AuditSeverities.Info,
  'A user completes the required actions of an action email.',
  AccessResourceTypes.User,
);

export const UserConsentGrantedAuditAction = securityAction(
  'user.consent-granted',
  AuditSeverities.Info,
  'A user grants consent to a client.',
  AccessResourceTypes.User,
);

export const UserConsentUpdatedAuditAction = securityAction(
  'user.consent-updated',
  AuditSeverities.Info,
  'A user updates their consent to a client.',
  AccessResourceTypes.User,
);

export const UserConsentRevokedAuditAction = securityAction(
  'user.consent-revoked',
  AuditSeverities.Warning,
  'A user revokes their consent to a client.',
  AccessResourceTypes.User,
);

export const UserSessionDeletedAuditAction = securityAction(
  'user.session-deleted',
  AuditSeverities.Info,
  'A user session expires and is removed by Keycloak (user session deleted event).',
  AccessResourceTypes.User,
);

export const UserOrganizationInvitationAcceptedAuditAction = securityAction(
  'user.organization-invitation-accepted',
  AuditSeverities.Info,
  'A user accepts an invitation to an organization.',
  AccessResourceTypes.User,
);

export const SessionDeletedAuditAction = securityAction(
  'session.deleted',
  AuditSeverities.Warning,
  'An administrator deletes a user session.',
  AccessResourceTypes.Session,
);

export const UserSessionsTerminatedAuditAction = securityAction(
  'user.sessions-terminated',
  AuditSeverities.Warning,
  'An administrator signs a user out of all their sessions.',
  AccessResourceTypes.User,
);

export const UserActionsEmailSentAuditAction = securityAction(
  'user.actions-email-sent',
  AuditSeverities.Info,
  'An administrator sends a user an email to complete required actions, such as a credential reset.',
  AccessResourceTypes.User,
);

export const RealmSessionsTerminatedAuditAction = securityAction(
  'realm.sessions-terminated',
  AuditSeverities.Critical,
  'An administrator signs all users out of the tenant realm.',
  AccessResourceTypes.Realm,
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
];
