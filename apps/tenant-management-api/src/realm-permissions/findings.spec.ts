import { emailDomain, evaluateRealm, isAllowedDomain } from './findings';
import { DEFAULT_RULES, mergeRules, RealmPermissionsRules } from './rules';
import type { RealmScan, ScannedUser } from './traversal';

describe('findings', () => {
  describe('isAllowedDomain', () => {
    const rules = (allowSubdomains: boolean) => ({ allowedEmailDomains: ['gov.ab.ca'], allowSubdomains });

    it.each([
      ['user@gov.ab.ca', true, true],
      ['USER@GOV.AB.CA', true, true],
      ['user@x.gov.ab.ca', true, true],
      ['user@x.gov.ab.ca', false, false],
      ['user@evilgov.ab.ca', true, false],
      ['user@gov.ab.ca.evil.com', true, false],
      ['user@gmail.com', true, false],
      ['first@last@gov.ab.ca', true, true],
      ['no-at-sign', true, false],
      [undefined, true, false],
    ])('treats %s as allowed=%s with subdomains %s', (email, allowSubdomains, expected) => {
      expect(isAllowedDomain(emailDomain(email), rules(allowSubdomains))).toBe(expected);
    });
  });

  describe('evaluateRealm', () => {
    const user = (overrides: Partial<ScannedUser> = {}): ScannedUser => ({
      id: 'user-1',
      username: 'kim',
      email: 'kim@gov.ab.ca',
      enabled: true,
      emailVerified: true,
      grants: [{ via: 'direct', reaches: ['manage-users'] }],
      ...overrides,
    });
    const scan = (overrides: Partial<RealmScan> = {}): RealmScan => ({
      realm: 'acme',
      truncated: false,
      clientCount: 2,
      clientsScanned: 2,
      clients: {
        'my-app-uuid': { clientId: 'my-app', enabled: true },
        'ci-uuid': { clientId: 'adsp-cli-ci', enabled: false },
      },
      defaultRole: { name: 'default-roles-acme', paths: {} },
      users: [],
      groups: [],
      composites: [],
      ...overrides,
    });
    const evaluate = (realmScan: RealmScan, rules: Partial<RealmPermissionsRules> = {}) =>
      evaluateRealm(realmScan, mergeRules(DEFAULT_RULES, rules));

    it('reports an internal user holding manage-users at info, so it does not alert', () => {
      const result = evaluate(scan({ users: [user()] }));

      expect(result.users).toEqual([
        expect.objectContaining({ id: 'user-1', checks: ['user-internal'], severity: 'info', flags: [] }),
      ]);
      expect(result.status).toBe('ok');
    });

    it('reports an external user at error even when the permission is only view-users', () => {
      const result = evaluate(
        scan({ users: [user({ email: 'kim@gmail.com', grants: [{ via: 'direct', reaches: ['view-users'] }] })] }),
      );

      expect(result.users[0]).toMatchObject({
        checks: ['user-external'],
        severity: 'error',
        flags: ['external-user'],
        emailDomain: 'gmail.com',
      });
      expect(result.status).toBe('findings');
    });

    it('treats a user without an email as external', () => {
      const result = evaluate(scan({ users: [user({ email: undefined })] }));

      expect(result.users[0]).toMatchObject({ checks: ['user-external'], email: null, emailDomain: null });
    });

    it('flags a disabled external user without lowering its severity', () => {
      const result = evaluate(scan({ users: [user({ email: 'kim@gmail.com', enabled: false })] }));

      expect(result.users[0]).toMatchObject({
        checks: ['user-external', 'user-disabled'],
        flags: ['external-user', 'disabled'],
        severity: 'error',
      });
    });

    it('reports an unverified email only when its check is enabled', () => {
      const unverified = scan({ users: [user({ emailVerified: false })] });

      expect(evaluate(unverified).users[0].checks).toEqual(['user-internal']);
      expect(
        evaluate(unverified, { checks: { ...DEFAULT_RULES.checks, unverifiedEmail: 'warn' } }).users[0],
      ).toMatchObject({ checks: ['user-internal', 'user-unverified-email'], severity: 'warn' });
    });

    it('lists every permission and route of a user on one record', () => {
      const result = evaluate(
        scan({
          users: [
            user({
              grants: [
                { via: 'direct', reaches: ['view-users'] },
                { via: 'group /support', reaches: ['manage-users', 'view-users'] },
              ],
            }),
          ],
        }),
      );

      expect(result.users).toHaveLength(1);
      expect(result.users[0]).toMatchObject({
        roles: ['manage-users', 'view-users'],
        via: ['direct', 'group /support'],
      });
    });

    it('does not report roles set to ignore, and uses the unlisted severity for roles not in the rules', () => {
      const result = evaluate(
        scan({
          users: [
            user({ id: 'ignored', grants: [{ via: 'direct', reaches: ['query-groups'] }] }),
            user({ id: 'unlisted', email: 'x@gmail.com', grants: [{ via: 'direct', reaches: ['new-role'] }] }),
          ],
        }),
        { roleSeverity: { 'query-groups': 'ignore' } },
      );

      expect(result.users.map(({ id }) => id)).toEqual(['unlisted']);
      expect(result.users[0].roles).toEqual(['new-role']);
    });

    describe('service accounts', () => {
      const serviceAccount = (clientUuid: string, username: string, reaches: string[]) =>
        user({ id: `sa-${username}`, username, email: undefined, serviceAccountClientId: clientUuid, grants: [{ via: 'direct', reaches }] });

      it('reports a service account not on the allow-list with manage-users at error', () => {
        const result = evaluate(scan({ users: [serviceAccount('my-app-uuid', 'service-account-my-app', ['manage-users'])] }));

        expect(result.users).toEqual([]);
        expect(result.serviceAccounts[0]).toMatchObject({
          clientId: 'my-app',
          checks: ['service-account-role'],
          notAllowedRoles: ['manage-users'],
          flags: ['not-allowed'],
          severity: 'error',
        });
      });

      it('caps a service account not on the allow-list at the severity of its permissions', () => {
        const result = evaluate(scan({ users: [serviceAccount('my-app-uuid', 'service-account-my-app', ['view-users'])] }));

        expect(result.serviceAccounts[0]).toMatchObject({ checks: ['service-account-role'], severity: 'info' });
      });

      it('reports adsp-cli-ci at info when it holds only the roles it is allowed', () => {
        const result = evaluate(
          scan({ users: [serviceAccount('ci-uuid', 'service-account-adsp-cli-ci', ['manage-users', 'manage-clients'])] }),
        );

        expect(result.serviceAccounts[0]).toMatchObject({
          checks: ['service-account-allowed'],
          flags: ['allowed', 'client-disabled'],
          severity: 'info',
          clientEnabled: false,
        });
      });

      it('reports roles outside the allow-list entry, such as realm-admin on adsp-cli-ci', () => {
        const result = evaluate(
          scan({ users: [serviceAccount('ci-uuid', 'service-account-adsp-cli-ci', ['manage-users', 'realm-admin'])] }),
        );

        expect(result.serviceAccounts[0]).toMatchObject({ notAllowedRoles: ['realm-admin'], severity: 'error' });
      });

      it('applies an allow-list entry only in its listed realms', () => {
        const rules = { allowedServiceAccounts: [{ clientId: 'my-app', realms: ['other'], roles: ['manage-users'] }] };
        const result = evaluate(
          scan({ users: [serviceAccount('my-app-uuid', 'service-account-my-app', ['manage-users'])] }),
          rules,
        );

        expect(result.serviceAccounts[0].checks).toEqual(['service-account-role']);
      });

      it('resolves a service account by its username when the client ID is missing', () => {
        const result = evaluate(scan({ users: [serviceAccount(undefined, 'service-account-my-app', ['manage-users'])] }));

        expect(result.serviceAccounts[0].clientId).toBe('my-app');
      });
    });

    it('reports a group at warn, and its external members at error', () => {
      const result = evaluate(
        scan({
          users: [
            user({ id: 'internal', grants: [{ via: 'group /support', reaches: ['manage-users'] }] }),
            user({ id: 'external', email: 'x@gmail.com', grants: [{ via: 'group /support', reaches: ['manage-users'] }] }),
          ],
          groups: [
            {
              id: 'g1',
              path: '/support',
              memberIds: ['internal', 'external'],
              grants: [{ via: 'group role mapping', reaches: ['manage-users'] }],
            },
          ],
        }),
      );

      expect(result.groups[0]).toMatchObject({
        path: '/support',
        memberCount: 2,
        externalMemberCount: 1,
        checks: ['group-role', 'group-external-member'],
        severity: 'error',
      });
    });

    it('reports a default role reaching manage-users at error with the path to it', () => {
      const path = ['default-roles-acme', 'ops', 'realm-management/manage-users'];
      const result = evaluate(scan({ defaultRole: { name: 'default-roles-acme', paths: { 'manage-users': path } } }));

      expect(result.defaultRole).toMatchObject({
        checks: ['default-role-monitored'],
        roles: ['manage-users'],
        path,
        flags: ['inherited-by-all'],
        severity: 'error',
      });
    });

    it('reports a default role reaching only ignored management roles as default-role-management-role', () => {
      const result = evaluate(
        scan({
          defaultRole: {
            name: 'default-roles-acme',
            paths: { 'query-groups': ['default-roles-acme', 'realm-management/query-groups'] },
          },
        }),
        { roleSeverity: { 'query-groups': 'ignore' } },
      );

      expect(result.defaultRole).toMatchObject({ checks: ['default-role-management-role'], severity: 'warn' });
    });

    it('reports a client composite role reaching manage-users at warn', () => {
      const result = evaluate(
        scan({
          composites: [
            {
              name: 'ops-admin',
              type: 'client',
              client: 'my-app',
              paths: { 'manage-users': ['my-app/ops-admin', 'realm-management/manage-users'] },
              holders: { users: 2, groups: 1 },
            },
          ],
        }),
      );

      expect(result.compositeRoles[0]).toMatchObject({
        checks: ['client-role-composite'],
        client: 'my-app',
        severity: 'warn',
        holders: { users: 2, groups: 1 },
      });
    });
  });
});
