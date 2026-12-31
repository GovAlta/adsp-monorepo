import { auditDefinitions } from '@abgov/adsp-service-sdk';
import { ACCESS_SERVICE_ID, AccessAuditActions } from './actions';

describe('access service audit actions', () => {
  const catalog = auditDefinitions(AccessAuditActions);

  it('records actions under the access-service namespace', () => {
    expect(ACCESS_SERVICE_ID.service).toBe('access-service');
  });

  it.each([
    ['user.created', 'info'],
    ['user.updated', 'info'],
    ['user.deleted', 'critical'],
    ['user.role-assigned', 'warning'],
    ['user.role-removed', 'warning'],
    ['service-account.created', 'warning'],
    ['service-account.credential-rotated', 'critical'],
    ['service-account.deleted', 'critical'],
    ['realm.configuration-changed', 'critical'],
    ['user.login-failed', 'warning'],
    ['user.login', 'info'],
    ['user.logout', 'info'],
    ['user.locked-out-temporarily', 'warning'],
    ['user.locked-out-permanently', 'warning'],
    ['user.impersonated', 'warning'],
    ['service-account.updated', 'warning'],
    ['user.group-added', 'warning'],
    ['user.group-removed', 'warning'],
    ['group.created', 'info'],
    ['group.updated', 'warning'],
    ['group.deleted', 'warning'],
    ['role.created', 'info'],
    ['role.updated', 'warning'],
    ['role.deleted', 'warning'],
    ['identity-provider.created', 'warning'],
    ['identity-provider.updated', 'critical'],
    ['identity-provider.deleted', 'critical'],
    ['authentication.configuration-changed', 'warning'],
    ['client-scope.changed', 'warning'],
    ['user.password-changed', 'warning'],
    ['user.password-reset', 'warning'],
    ['service-account.login-failed', 'warning'],
    ['user.registered', 'info'],
    ['user.identity-linked', 'warning'],
    ['user.identity-unlinked', 'warning'],
    ['user.identity-link-added', 'warning'],
    ['user.identity-link-removed', 'warning'],
    ['user.credential-removed', 'warning'],
    ['user.credential-deleted', 'warning'],
    ['user.email-changed', 'warning'],
    ['user.account-deleted', 'critical'],
    ['user.password-change-failed', 'warning'],
    ['user.password-reset-failed', 'warning'],
    ['user.lockout-cleared', 'warning'],
    ['realm.lockouts-cleared', 'warning'],
    ['component.created', 'critical'],
    ['component.updated', 'critical'],
    ['component.deleted', 'critical'],
    ['client-initial-access.created', 'warning'],
    ['client-initial-access.deleted', 'warning'],
    ['user.credential-updated', 'warning'],
    ['user.identity-link-overridden', 'critical'],
    ['user.identity-first-login', 'info'],
    ['user.identity-account-linked', 'warning'],
    ['user.impersonation-failed', 'warning'],
    ['user.logout-failed', 'warning'],
    ['user.token-exchanged', 'warning'],
    ['user.token-exchange-failed', 'warning'],
    ['service-account.registered', 'warning'],
    ['service-account.registration-updated', 'warning'],
    ['service-account.registration-deleted', 'critical'],
    ['user.profile-updated', 'info'],
    ['user.email-verified', 'info'],
    ['user.profile-verified', 'info'],
    ['user.password-reset-requested', 'info'],
    ['user.required-actions-executed', 'info'],
    ['user.consent-granted', 'info'],
    ['user.consent-updated', 'info'],
    ['user.consent-revoked', 'warning'],
    ['user.session-deleted', 'info'],
    ['user.organization-invitation-accepted', 'info'],
    ['session.deleted', 'warning'],
    ['user.sessions-terminated', 'warning'],
    ['user.actions-email-sent', 'info'],
    ['realm.sessions-terminated', 'critical'],
  ])('registers %s with %s severity', (action, severity) => {
    expect(catalog[action]?.severity).toBe(severity);
  });

  it('registers only the cataloged actions', () => {
    expect(Object.keys(catalog)).toHaveLength(75);
  });

  it.each(AccessAuditActions.map(({ name }) => name))('registers %s as a version 1 security action', (action) => {
    expect(catalog[action]).toMatchObject({ version: 1, category: 'security' });
  });

  it.each(AccessAuditActions.map(({ name }) => name))('retains %s under the security retention class', (action) => {
    expect(catalog[action].retentionClass).toBe('security');
  });

  it.each([
    ['user.created', 'user'],
    ['user.deleted', 'user'],
    ['user.role-assigned', 'user'],
    ['service-account.credential-rotated', 'service-account'],
    ['realm.configuration-changed', 'realm'],
  ])('requires %s records to have a %s resource', (action, resourceType) => {
    expect(catalog[action].resourceType).toBe(resourceType);
  });

  it('does not require a resource for a failed login of an unknown user', () => {
    expect(catalog['user.login-failed'].resourceType).toBeUndefined();
  });
});
