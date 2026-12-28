import { adspId } from '@abgov/adsp-service-sdk';
import type { DomainEvent } from '@core-services/core-common';
import { toAccessAuditRecord } from './records';

describe('toAccessAuditRecord', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/6f0d3c1a2b4e5f6a7b8c9d0e`;
  const timestamp = new Date('2026-11-04T16:20:41.702Z');
  const adminId = '1d2c3b4a-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const userId = '9a8b7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d';
  const clientUuid = '4b5c6d7e-8f9a-4b0c-9d1e-2f3a4b5c6d7e';
  const groupId = '5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f';
  const authDetails = {
    userId: adminId,
    realmId: 'core-realm-id',
    clientId: '7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928',
    ipAddress: '192.0.2.10',
    realmName: 'core',
  };

  const adminEvent = (name: string, payload: Record<string, unknown> = {}): DomainEvent => {
    const [operationType, resourceType] = name.split('-');
    return {
      namespace: 'access-service',
      name,
      tenantId,
      timestamp,
      payload: {
        error: null,
        realmId: 'test-tenant-realm',
        authDetails,
        operationType,
        resourceType,
        resourcePath: null,
        representation: null,
        ...payload,
      },
    };
  };

  const userEvent = (name: string, payload: Record<string, unknown> = {}): DomainEvent => ({
    namespace: 'access-service',
    name,
    tenantId,
    timestamp,
    payload: {
      id: '3e2d1c0b-9a8f-4e7d-8c6b-5a4f3e2d1c0b',
      time: timestamp.getTime(),
      type: name,
      error: 'invalid_user_credentials',
      userId: null,
      details: { username: 'jordan.tester', redirect_uri: 'https://app.example.test/callback' },
      realmId: 'test-tenant-realm',
      clientId: 'tenant-app',
      ipAddress: '192.0.2.20',
      realmName: 'test-tenant-realm',
      sessionId: null,
      ...payload,
    },
  });

  const userRepresentation = JSON.stringify({
    username: 'jordan.tester',
    firstName: 'Jordan',
    lastName: 'Tester',
    email: 'jordan.tester@example.test',
    attributes: { phoneNumber: ['780-555-0100'], dateOfBirth: ['1990-01-01'] },
    enabled: true,
  });
  const roleRepresentation = JSON.stringify([
    { id: 'd1e2f3a4-b5c6-4d7e-8f9a-0b1c2d3e4f5a', name: 'value-reader', description: 'Reader role.', composite: false },
    { id: 'e2f3a4b5-c6d7-4e8f-9a0b-1c2d3e4f5a6b', name: 'value-writer', composite: false },
  ]);
  const clientRepresentation = JSON.stringify({
    id: clientUuid,
    clientId: 'urn:ads:test-tenant:case-service',
    name: 'Case service',
    secret: 'client-secret-value',
  });

  describe('admin events', () => {
    it.each([
      ['CREATE-USER', `users/${userId}`, userRepresentation, 'user.created'],
      ['UPDATE-USER', `users/${userId}`, userRepresentation, 'user.updated'],
      ['DELETE-USER', `users/${userId}`, null, 'user.deleted'],
      [
        'CREATE-CLIENT_ROLE_MAPPING',
        `users/${userId}/role-mappings/clients/${clientUuid}`,
        roleRepresentation,
        'user.role-assigned',
      ],
      [
        'DELETE-CLIENT_ROLE_MAPPING',
        `users/${userId}/role-mappings/clients/${clientUuid}`,
        roleRepresentation,
        'user.role-removed',
      ],
      ['CREATE-CLIENT', `clients/${clientUuid}`, clientRepresentation, 'service-account.created'],
      ['DELETE-CLIENT', `clients/${clientUuid}`, null, 'service-account.deleted'],
      ['ACTION-CLIENT', `clients/${clientUuid}/client-secret`, null, 'service-account.credential-rotated'],
      ['CREATE-REALM_ROLE_MAPPING', `users/${userId}/role-mappings/realm`, roleRepresentation, 'user.role-assigned'],
      ['DELETE-REALM_ROLE_MAPPING', `users/${userId}/role-mappings/realm`, roleRepresentation, 'user.role-removed'],
      ['ACTION-USER', `users/${userId}/reset-password`, null, 'user.password-reset'],
      ['UPDATE-CLIENT', `clients/${clientUuid}`, clientRepresentation, 'service-account.updated'],
      ['CREATE-GROUP', `groups/${groupId}`, '{"name":"case-workers"}', 'group.created'],
      ['CREATE-GROUP', `groups/${groupId}/children/${clientUuid}`, '{"name":"sub"}', 'group.created'],
      ['UPDATE-GROUP', `groups/${groupId}`, '{"name":"case-workers"}', 'group.updated'],
      ['DELETE-GROUP', `groups/${groupId}`, null, 'group.deleted'],
      ['CREATE-GROUP_MEMBERSHIP', `users/${userId}/groups/${groupId}`, null, 'user.group-added'],
      ['DELETE-GROUP_MEMBERSHIP', `users/${userId}/groups/${groupId}`, null, 'user.group-removed'],
      ['CREATE-REALM_ROLE', 'roles/case-reader', '{"name":"case-reader"}', 'role.created'],
      ['UPDATE-REALM_ROLE', 'roles-by-id/' + groupId, '{"name":"case-reader"}', 'role.updated'],
      ['DELETE-CLIENT_ROLE', `clients/${clientUuid}/roles/case-reader`, null, 'role.deleted'],
      [
        'CREATE-IDENTITY_PROVIDER',
        'identity-provider/instances/alberta-ca',
        '{"alias":"alberta-ca"}',
        'identity-provider.created',
      ],
      [
        'UPDATE-IDENTITY_PROVIDER',
        'identity-provider/instances/alberta-ca',
        '{"alias":"alberta-ca"}',
        'identity-provider.updated',
      ],
      ['DELETE-IDENTITY_PROVIDER', 'identity-provider/instances/alberta-ca', null, 'identity-provider.deleted'],
      ['UPDATE-AUTH_FLOW', `authentication/flows/${groupId}`, null, 'authentication.configuration-changed'],
      ['CREATE-CLIENT_SCOPE', `client-scopes/${groupId}`, '{"name":"profile"}', 'client-scope.changed'],
      ['DELETE-CLIENT_SCOPE', `client-scopes/${groupId}`, null, 'client-scope.changed'],
      [
        'UPDATE-PROTOCOL_MAPPER',
        `client-scopes/${groupId}/protocol-mappers/models/${clientUuid}`,
        null,
        'client-scope.changed',
      ],
      [
        'CREATE-AUTH_EXECUTION',
        'authentication/flows/browser/executions/execution',
        null,
        'authentication.configuration-changed',
      ],
      ['DELETE-AUTHENTICATOR_CONFIG', `authentication/config/${groupId}`, null, 'authentication.configuration-changed'],
      ['UPDATE-REALM', null, '{"realm":"test-tenant-realm"}', 'realm.configuration-changed'],
      ['UPDATE-REALM', 'events/config', '{"eventsEnabled":true}', 'realm.configuration-changed'],
      ['CREATE-USER', `users/${userId}/federated-identity/alberta-ca`, null, 'user.identity-link-added'],
      ['DELETE-USER', `users/${userId}/federated-identity/alberta-ca`, null, 'user.identity-link-removed'],
      ['ACTION-USER', `users/${userId}/credentials/${groupId}`, null, 'user.credential-deleted'],
      ['DELETE-USER_LOGIN_FAILURE', `attack-detection/brute-force/users/${userId}`, null, 'user.lockout-cleared'],
      ['DELETE-USER_LOGIN_FAILURE', 'attack-detection/brute-force/users', null, 'realm.lockouts-cleared'],
      ['DELETE-USER_SESSION', `sessions/${groupId}`, null, 'session.deleted'],
      ['ACTION-USER', `users/${userId}/logout`, null, 'user.sessions-terminated'],
      ['ACTION-USER', `users/${userId}/execute-actions-email`, null, 'user.actions-email-sent'],
      ['ACTION-REALM', 'logout-all', null, 'realm.sessions-terminated'],
      ['CREATE-COMPONENT', `components/${groupId}`, '{"name":"rsa-generated"}', 'component.created'],
      ['UPDATE-COMPONENT', `components/${groupId}`, '{"name":"rsa-generated"}', 'component.updated'],
      ['DELETE-COMPONENT', `components/${groupId}`, null, 'component.deleted'],
      [
        'CREATE-CLIENT_INITIAL_ACCESS_MODEL',
        'clients-initial-access',
        '{"token":"abc"}',
        'client-initial-access.created',
      ],
      [
        'DELETE-CLIENT_INITIAL_ACCESS_MODEL',
        `clients-initial-access/${groupId}`,
        null,
        'client-initial-access.deleted',
      ],
    ])('records %s on %s as %s', (name, resourcePath, representation, action) => {
      const event = adminEvent(name, { resourcePath, representation });

      const record = toAccessAuditRecord(event);

      expect(record?.action.name).toBe(action);
    });

    it('records the identity provider alias of an admin identity link removal', () => {
      const event = adminEvent('DELETE-USER', { resourcePath: `users/${userId}/federated-identity/alberta-ca` });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'user', id: userId });
      expect(record.details.metadata).toMatchObject({ identityProvider: 'alberta-ca' });
    });

    it('records a component by name without its configuration or a registration token', () => {
      const component = adminEvent('UPDATE-COMPONENT', {
        resourcePath: `components/${groupId}`,
        representation: '{"name":"rsa-generated","config":{"privateKey":["PRIVATE-KEY-VALUE"]}}',
      });
      const token = adminEvent('CREATE-CLIENT_INITIAL_ACCESS_MODEL', {
        resourcePath: 'clients-initial-access',
        representation: '{"token":"TOKEN-VALUE"}',
      });

      const componentRecord = toAccessAuditRecord(component);
      const tokenRecord = toAccessAuditRecord(token);

      expect(componentRecord.details.resource).toEqual({ type: 'component', id: groupId, name: 'rsa-generated' });
      expect(tokenRecord.details.resource).toEqual({ type: 'client-initial-access', id: 'test-tenant-realm' });
      expect(JSON.stringify([componentRecord, tokenRecord])).not.toMatch(/PRIVATE-KEY-VALUE|TOKEN-VALUE/);
    });

    it('records clearing the lockout of all users against the realm', () => {
      const event = adminEvent('DELETE-USER_LOGIN_FAILURE', { resourcePath: 'attack-detection/brute-force/users' });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'realm', id: 'test-tenant-realm' });
    });

    it('records the affected user as the resource, named by username', () => {
      const event = adminEvent('CREATE-USER', { resourcePath: `users/${userId}`, representation: userRepresentation });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'user', id: userId, name: 'jordan.tester' });
    });

    it('records a deleted user without a name since the event has no representation', () => {
      const event = adminEvent('DELETE-USER', { resourcePath: `users/${userId}` });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'user', id: userId });
    });

    it('does not copy personal information from the user representation', () => {
      const event = adminEvent('UPDATE-USER', { resourcePath: `users/${userId}`, representation: userRepresentation });

      const record = toAccessAuditRecord(event);

      expect(JSON.stringify(record)).not.toMatch(/example\.test|780-555-0100|1990-01-01|Jordan/);
    });

    it('records the administrator as the actor', () => {
      const event = adminEvent('DELETE-USER', { resourcePath: `users/${userId}` });

      const record = toAccessAuditRecord(event);

      expect(record.details.actor).toEqual({ id: adminId, type: 'user' });
    });

    it('records the realm, operation, resource path and administrator realm as metadata', () => {
      const event = adminEvent('DELETE-USER', { resourcePath: `users/${userId}` });

      const record = toAccessAuditRecord(event);

      expect(record.details.metadata).toEqual({
        realm: 'test-tenant-realm',
        operationType: 'DELETE',
        resourcePath: `users/${userId}`,
        actorRealm: 'core',
      });
    });

    it('uses the administrator realm ID when the realm name is not provided', () => {
      const { realmName: _realmName, ...detailsWithoutName } = authDetails;
      const event = adminEvent('DELETE-USER', { resourcePath: `users/${userId}`, authDetails: detailsWithoutName });

      const record = toAccessAuditRecord(event);

      expect(record.details.metadata.actorRealm).toBe('core-realm-id');
    });

    it('does not record the administrator IP address', () => {
      const event = adminEvent('DELETE-USER', { resourcePath: `users/${userId}` });

      const record = toAccessAuditRecord(event);

      expect(JSON.stringify(record)).not.toContain('192.0.2.10');
    });

    it('matches resource paths with a leading slash', () => {
      const event = adminEvent('DELETE-USER', { resourcePath: `/users/${userId}` });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'user', id: userId });
    });

    it('records the assigned client role names and client as metadata', () => {
      const event = adminEvent('CREATE-CLIENT_ROLE_MAPPING', {
        resourcePath: `users/${userId}/role-mappings/clients/${clientUuid}`,
        representation: roleRepresentation,
      });

      const record = toAccessAuditRecord(event);

      expect(record.details.metadata).toMatchObject({ roles: ['value-reader', 'value-writer'], clientId: clientUuid });
    });

    it('records the user of a role mapping as the resource', () => {
      const event = adminEvent('DELETE-CLIENT_ROLE_MAPPING', {
        resourcePath: `users/${userId}/role-mappings/clients/${clientUuid}`,
        representation: roleRepresentation,
      });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'user', id: userId });
    });

    it.each(['[]', 'not json', null])('does not record a role mapping with representation %s', (representation) => {
      const event = adminEvent('CREATE-CLIENT_ROLE_MAPPING', {
        resourcePath: `users/${userId}/role-mappings/clients/${clientUuid}`,
        representation,
      });

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it('records a created client as a service account named by its client ID', () => {
      const event = adminEvent('CREATE-CLIENT', {
        resourcePath: `clients/${clientUuid}`,
        representation: clientRepresentation,
      });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({
        type: 'service-account',
        id: clientUuid,
        name: 'urn:ads:test-tenant:case-service',
      });
    });

    it('records the client of a regenerated secret as the resource', () => {
      const event = adminEvent('ACTION-CLIENT', { resourcePath: `clients/${clientUuid}/client-secret` });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'service-account', id: clientUuid });
    });

    it('never records the regenerated client secret', () => {
      const event = adminEvent('ACTION-CLIENT', {
        resourcePath: `clients/${clientUuid}/client-secret`,
        representation: JSON.stringify({ type: 'secret', value: 'regenerated-secret-value' }),
      });

      const record = toAccessAuditRecord(event);

      expect(JSON.stringify(record)).not.toContain('regenerated-secret-value');
    });

    it('records the tenant realm as the resource of a realm change', () => {
      const event = adminEvent('UPDATE-REALM', { resourcePath: 'events/config' });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'realm', id: 'test-tenant-realm' });
    });

    it.each([
      ['DELETE-USER', `users/${userId}/consents/tenant-app`],
      ['UPDATE-USER_PROFILE', 'users/profile'],
      ['CREATE-GROUP', `groups/${groupId}/role-mappings/realm`],
      ['UPDATE-REALM_ROLE', `roles/case-reader/composites`],
      ['CREATE-IDENTITY_PROVIDER', 'identity-provider/instances/alberta-ca/mappers/mapper-id'],
      ['ACTION-CLIENT', `clients/${clientUuid}/push-revocation`],
    ])('does not record %s on %s', (name, resourcePath) => {
      const event = adminEvent(name, { resourcePath, representation: roleRepresentation });

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it('never records the client secret of an identity provider', () => {
      const event = adminEvent('UPDATE-IDENTITY_PROVIDER', {
        resourcePath: 'identity-provider/instances/alberta-ca',
        representation: JSON.stringify({ alias: 'alberta-ca', config: { clientSecret: 'idp-secret-value' } }),
      });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'identity-provider', id: 'alberta-ca' });
      expect(JSON.stringify(record)).not.toContain('idp-secret-value');
    });

    it('records the group of a membership change as metadata of the user', () => {
      const event = adminEvent('CREATE-GROUP_MEMBERSHIP', { resourcePath: `users/${userId}/groups/${groupId}` });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'user', id: userId });
      expect(record.details.metadata).toMatchObject({ groupId });
    });

    it('records a client role with its name and client', () => {
      const event = adminEvent('CREATE-CLIENT_ROLE', {
        resourcePath: `clients/${clientUuid}/roles/case-reader`,
        representation: '{"name":"case-reader"}',
      });

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toEqual({ type: 'role', id: 'case-reader', name: 'case-reader' });
      expect(record.details.metadata).toMatchObject({ clientId: clientUuid });
    });

    it('does not record an admin event without an administrator', () => {
      const event = adminEvent('DELETE-USER', { resourcePath: `users/${userId}`, authDetails: { realmId: 'core' } });

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it('gives a redelivered admin event the same event ID', () => {
      const event = adminEvent('DELETE-USER', { resourcePath: `users/${userId}` });

      const first = toAccessAuditRecord(event);
      const redelivered = toAccessAuditRecord({ ...event, timestamp: new Date(timestamp.toISOString()) });

      expect(redelivered.details.eventId).toBe(first.details.eventId);
    });

    it('gives admin events at different times different event IDs', () => {
      const event = adminEvent('DELETE-USER', { resourcePath: `users/${userId}` });

      const first = toAccessAuditRecord(event);
      const later = toAccessAuditRecord({ ...event, timestamp: new Date(timestamp.getTime() + 1) });

      expect(later.details.eventId).not.toBe(first.details.eventId);
    });

    it('gives distinct role changes in the same millisecond different event IDs', () => {
      const path = `users/${userId}/role-mappings/clients/${clientUuid}`;
      const first = toAccessAuditRecord(
        adminEvent('DELETE-CLIENT_ROLE_MAPPING', { resourcePath: path, representation: '[{"name":"audit-admin"}]' }),
      );
      const second = toAccessAuditRecord(
        adminEvent('DELETE-CLIENT_ROLE_MAPPING', { resourcePath: path, representation: '[{"name":"audit-writer"}]' }),
      );

      expect(second.details.eventId).not.toBe(first.details.eventId);
    });

    it('identifies admin events with a UUID', () => {
      const event = adminEvent('DELETE-USER', { resourcePath: `users/${userId}` });

      const record = toAccessAuditRecord(event);

      expect(record.details.eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    });
  });

  describe('login failures', () => {
    it('records a LOGIN_ERROR as a failed user.login-failed', () => {
      const event = userEvent('LOGIN_ERROR');

      const record = toAccessAuditRecord(event);

      expect(record).toMatchObject({ action: { name: 'user.login-failed' }, details: { status: 'failure' } });
    });

    it('identifies the record by the Keycloak event ID', () => {
      const event = userEvent('LOGIN_ERROR');

      const record = toAccessAuditRecord(event);

      expect(record.details.eventId).toBe('3e2d1c0b-9a8f-4e7d-8c6b-5a4f3e2d1c0b');
    });

    it('names the actor of an unknown user by the attempted username without using it as the ID', () => {
      const event = userEvent('LOGIN_ERROR');

      const record = toAccessAuditRecord(event);

      expect(record.details.actor).toEqual({ id: 'unknown', type: 'user', name: 'jordan.tester' });
    });

    it('truncates an oversized attempted username and client ID', () => {
      const event = userEvent('LOGIN_ERROR', {
        clientId: 'c'.repeat(3000),
        details: { username: 'u'.repeat(3000) },
      });

      const record = toAccessAuditRecord(event);

      expect(record.details.actor).toEqual({ id: 'unknown', type: 'user', name: 'u'.repeat(255) });
      expect(record.details.metadata.clientId).toBe('c'.repeat(255));
    });

    it('records no resource for an unknown user', () => {
      const event = userEvent('LOGIN_ERROR');

      const record = toAccessAuditRecord(event);

      expect(record.details.resource).toBeUndefined();
    });

    it('records a known user as the actor and the resource', () => {
      const event = userEvent('LOGIN_ERROR', { userId });

      const record = toAccessAuditRecord(event);

      expect(record.details).toMatchObject({
        actor: { id: userId, type: 'user', name: 'jordan.tester' },
        resource: { type: 'user', id: userId },
      });
    });

    it('records an unknown actor when neither user nor username is provided', () => {
      const event = userEvent('LOGIN_ERROR', { error: 'client_not_found', details: { grant_type: 'password' } });

      const record = toAccessAuditRecord(event);

      expect(record.details.actor).toEqual({ id: 'unknown', type: 'user' });
    });

    it('records the realm, client and failure reason as metadata', () => {
      const event = userEvent('LOGIN_ERROR');

      const record = toAccessAuditRecord(event);

      expect(record.details.metadata).toEqual({
        realm: 'test-tenant-realm',
        clientId: 'tenant-app',
        reason: 'invalid_user_credentials',
      });
    });

    it('does not copy other login details or the IP address', () => {
      const event = userEvent('LOGIN_ERROR');

      const record = toAccessAuditRecord(event);

      expect(JSON.stringify(record)).not.toMatch(/callback|192\.0\.2\.20/);
    });

    it.each(['IDENTITY_PROVIDER_LOGIN_ERROR', 'IDENTITY_PROVIDER_RESPONSE_ERROR'])(
      'records %s as a failed user.login-failed with the identity provider',
      (name) => {
        const event = userEvent(name, {
          error: 'identity_provider_login_failure',
          details: { identity_provider: 'alberta-ca', username: 'jordan.tester' },
        });

        const record = toAccessAuditRecord(event);

        expect(record).toMatchObject({
          action: { name: 'user.login-failed' },
          details: { status: 'failure', metadata: { identityProvider: 'alberta-ca' } },
        });
      },
    );

    it('records the session of the failed login when present', () => {
      const event = userEvent('LOGIN_ERROR', { userId, sessionId: 'b7c8d9e0-f1a2-4b3c-8d4e-5f6a7b8c9d0e' });

      const record = toAccessAuditRecord(event);

      expect(record.details.sessionId).toBe('b7c8d9e0-f1a2-4b3c-8d4e-5f6a7b8c9d0e');
    });

    it.each(['CODE_TO_TOKEN', 'REFRESH_TOKEN'])('does not record %s', (name) => {
      const event = userEvent(name, { error: null, userId });

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it('does not record a login failure without a Keycloak event ID', () => {
      const event = userEvent('LOGIN_ERROR', { id: undefined });

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });
  });

  describe('successful user events', () => {
    it.each([
      ['LOGIN', 'user.login'],
      ['LOGOUT', 'user.logout'],
      ['USER_DISABLED_BY_TEMPORARY_LOCKOUT', 'user.locked-out-temporarily'],
      ['USER_DISABLED_BY_PERMANENT_LOCKOUT', 'user.locked-out-permanently'],
      ['UPDATE_PASSWORD', 'user.password-changed'],
      ['RESET_PASSWORD', 'user.password-changed'],
      ['REGISTER', 'user.registered'],
      ['FEDERATED_IDENTITY_LINK', 'user.identity-linked'],
      ['REMOVE_FEDERATED_IDENTITY', 'user.identity-unlinked'],
      ['REMOVE_CREDENTIAL', 'user.credential-removed'],
      ['UPDATE_EMAIL', 'user.email-changed'],
      ['DELETE_ACCOUNT', 'user.account-deleted'],
      ['UPDATE_CREDENTIAL', 'user.credential-updated'],
      ['FEDERATED_IDENTITY_OVERRIDE_LINK', 'user.identity-link-overridden'],
      ['IDENTITY_PROVIDER_FIRST_LOGIN', 'user.identity-first-login'],
      ['IDENTITY_PROVIDER_LINK_ACCOUNT', 'user.identity-account-linked'],
      ['TOKEN_EXCHANGE', 'user.token-exchanged'],
      ['UPDATE_PROFILE', 'user.profile-updated'],
      ['VERIFY_EMAIL', 'user.email-verified'],
      ['VERIFY_PROFILE', 'user.profile-verified'],
      ['SEND_RESET_PASSWORD', 'user.password-reset-requested'],
      ['EXECUTE_ACTIONS', 'user.required-actions-executed'],
      ['GRANT_CONSENT', 'user.consent-granted'],
      ['UPDATE_CONSENT', 'user.consent-updated'],
      ['REVOKE_GRANT', 'user.consent-revoked'],
      ['USER_SESSION_DELETED', 'user.session-deleted'],
      ['INVITE_ORG', 'user.organization-invitation-accepted'],
    ])('records %s as %s with the user as actor and resource', (name, action) => {
      const event = userEvent(name, { error: null, userId, sessionId: 'b7c8d9e0-f1a2-4b3c-8d4e-5f6a7b8c9d0e' });

      const record = toAccessAuditRecord(event);

      expect(record).toMatchObject({
        action: { name: action },
        details: {
          status: 'success',
          actor: { id: userId, type: 'user' },
          resource: { type: 'user', id: userId },
          sessionId: 'b7c8d9e0-f1a2-4b3c-8d4e-5f6a7b8c9d0e',
          metadata: { realm: 'test-tenant-realm', clientId: 'tenant-app' },
        },
      });
    });

    it.each([
      ['IMPERSONATE_ERROR', 'user.impersonation-failed'],
      ['LOGOUT_ERROR', 'user.logout-failed'],
      ['TOKEN_EXCHANGE_ERROR', 'user.token-exchange-failed'],
    ])('records %s as a failed %s only when the user is known', (name, action) => {
      const known = toAccessAuditRecord(userEvent(name, { error: 'not_allowed', userId }));
      const unknown = toAccessAuditRecord(userEvent(name, { error: 'not_allowed' }));

      expect(known).toMatchObject({
        action: { name: action },
        details: {
          status: 'failure',
          actor: { id: userId, type: 'user' },
          resource: { type: 'user', id: userId },
          metadata: { realm: 'test-tenant-realm', reason: 'not_allowed' },
        },
      });
      expect(unknown).toBeUndefined();
    });

    it.each([
      ['CLIENT_REGISTER', 'service-account.registered'],
      ['CLIENT_UPDATE', 'service-account.registration-updated'],
      ['CLIENT_DELETE', 'service-account.registration-deleted'],
    ])('records %s as %s with an unknown actor when no user is known', (name, action) => {
      const event = userEvent(name, { error: null, clientId: 'new-client', userId: undefined });

      const record = toAccessAuditRecord(event);

      expect(record).toMatchObject({
        action: { name: action },
        details: {
          status: 'success',
          actor: { id: 'unknown', type: 'service' },
          resource: { type: 'service-account', id: 'new-client', name: 'new-client' },
        },
      });
    });

    it('does not record a client registration without a client', () => {
      const event = userEvent('CLIENT_REGISTER', { error: null, clientId: undefined });

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it('records the identity provider alias of an identity link event', () => {
      const event = userEvent('REMOVE_FEDERATED_IDENTITY', {
        error: null,
        userId,
        details: { identity_provider: 'alberta-ca', identity_provider_identity: 'jordan.tester' },
      });

      const record = toAccessAuditRecord(event);

      expect(record.details.metadata).toMatchObject({ identityProvider: 'alberta-ca' });
      expect(JSON.stringify(record)).not.toMatch(/jordan/);
    });

    it.each([
      ['UPDATE_PASSWORD_ERROR', 'user.password-change-failed'],
      ['RESET_PASSWORD_ERROR', 'user.password-reset-failed'],
    ])('records %s as a failed %s without reading the details', (name, action) => {
      const event = userEvent(name, { error: 'password_rejected', userId });

      const record = toAccessAuditRecord(event);

      expect(record).toMatchObject({
        action: { name: action },
        details: {
          status: 'failure',
          actor: { id: userId, type: 'user' },
          resource: { type: 'user', id: userId },
          metadata: { realm: 'test-tenant-realm', reason: 'password_rejected' },
        },
      });
      expect(JSON.stringify(record)).not.toMatch(/jordan|callback|192\.0\.2\.20/);
    });

    it('records a failed password change of an unknown user with an unknown actor', () => {
      const event = userEvent('UPDATE_PASSWORD_ERROR', { error: 'password_rejected' });

      const record = toAccessAuditRecord(event);

      expect(record.details.actor).toEqual({ id: 'unknown', type: 'user' });
      expect(record.details.resource).toBeUndefined();
    });

    it('does not record a failed password reset without a user', () => {
      const event = userEvent('RESET_PASSWORD_ERROR', { error: 'expired_code' });

      expect(toAccessAuditRecord(event)).toBeUndefined();
    });

    it('does not copy the username, details or IP address of a login', () => {
      const event = userEvent('LOGIN', { error: null, userId });

      const record = toAccessAuditRecord(event);

      expect(JSON.stringify(record)).not.toMatch(/jordan|callback|192\.0\.2\.20/);
    });

    it('does not record a login without a user', () => {
      const event = userEvent('LOGIN', { error: null });

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it('records CLIENT_LOGIN_ERROR as a failed service-account.login-failed named by the submitted client', () => {
      const event = userEvent('CLIENT_LOGIN_ERROR', {
        error: 'invalid_client_credentials',
        clientId: 'c'.repeat(3000),
        details: {},
      });

      const record = toAccessAuditRecord(event);

      expect(record).toMatchObject({
        action: { name: 'service-account.login-failed' },
        details: {
          status: 'failure',
          actor: { id: 'unknown', type: 'service', name: 'c'.repeat(255) },
          metadata: { realm: 'test-tenant-realm', reason: 'invalid_client_credentials' },
        },
      });
      expect(record.details.resource).toBeUndefined();
    });

    it('records IMPERSONATE with the impersonator as actor name and the impersonated user as resource', () => {
      const event = userEvent('IMPERSONATE', {
        error: null,
        userId,
        details: { impersonator: 'admin.tester', impersonator_realm: 'core', username: 'jordan.tester' },
      });

      const record = toAccessAuditRecord(event);

      expect(record).toMatchObject({
        action: { name: 'user.impersonated' },
        details: {
          status: 'success',
          actor: { id: 'unknown', type: 'user', name: 'admin.tester' },
          resource: { type: 'user', id: userId },
          metadata: { realm: 'test-tenant-realm', impersonatorRealm: 'core' },
        },
      });
      expect(JSON.stringify(record)).not.toMatch(/jordan|192\.0\.2\.20/);
    });

    it('does not record an IMPERSONATE without a user', () => {
      const event = userEvent('IMPERSONATE', { error: null });

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it.each(['CLIENT_LOGIN'])('does not record %s', (name) => {
      const event = userEvent(name, { error: null, userId, clientId: 'tenant-app' });

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });
  });

  describe('event context', () => {
    it('records the event in the tenant of the domain event', () => {
      const event = userEvent('LOGIN_ERROR');

      const record = toAccessAuditRecord(event);

      expect(record.details.tenantId).toBe(tenantId);
    });

    it('records the event at the time of the domain event', () => {
      const event = adminEvent('UPDATE-REALM');

      const record = toAccessAuditRecord(event);

      expect(record.details.occurredAt).toEqual(timestamp);
    });

    it('records the correlation ID of the domain event', () => {
      const event = { ...adminEvent('UPDATE-REALM'), correlationId: 'test-tenant-realm' };

      const record = toAccessAuditRecord(event);

      expect(record.details.correlationId).toBe('test-tenant-realm');
    });

    it('omits an empty correlation ID', () => {
      const event = { ...adminEvent('UPDATE-REALM'), correlationId: '' };

      const record = toAccessAuditRecord(event);

      expect(record.details.correlationId).toBeUndefined();
    });

    it('does not record events of other namespaces', () => {
      const event = { ...adminEvent('DELETE-USER', { resourcePath: `users/${userId}` }), namespace: 'form-service' };

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it('does not record events without a tenant', () => {
      const event = { ...adminEvent('DELETE-USER', { resourcePath: `users/${userId}` }), tenantId: undefined };

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it('does not record events without a valid timestamp', () => {
      const event = { ...userEvent('LOGIN_ERROR'), timestamp: new Date('invalid') };

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it.each(['constructor', '__proto__', 'toString'])('does not record an event named %s', (name) => {
      const event = adminEvent(name, { resourcePath: `users/${userId}` });

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });

    it('does not record an event without a payload', () => {
      const event = { ...adminEvent('DELETE-USER'), payload: undefined };

      const record = toAccessAuditRecord(event);

      expect(record).toBeUndefined();
    });
  });
});
