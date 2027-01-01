import { execFileSync } from 'child_process';
import * as path from 'path';
import { pathToFileURL } from 'url';
import {
  createAllTenantRealmAdminScopes,
  createRealmSecurityConfig,
  createTenantRealmAdminScopes,
  MEMBERSHIP_READER_REALM_ROLES,
  REALM_PERMISSIONS_MONITOR_REALM_ROLES,
  WORKSPACE_REGISTRAR_REALM_ROLES,
} from './configuration';

// tools/keycloak/setup-realm-scopes.mjs keeps its own copy of the roles for realms that already exist. It's plain ESM
// run by node, so it's read in a child process instead of through Jest's transform.
const scriptUrl = pathToFileURL(path.resolve(__dirname, '../../../../tools/keycloak/setup-realm-scopes.mjs')).href;
const backfillUrl = pathToFileURL(path.resolve(__dirname, '../../../../tools/keycloak/backfill-realm-security.mjs')).href;
const planBackfill = (realm: Record<string, unknown>): Record<string, unknown> =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { planRealmSettings } from '${backfillUrl}'; console.log(JSON.stringify(planRealmSettings(JSON.parse(process.env.REALM))));`,
      ],
      { encoding: 'utf8', env: { ...process.env, REALM: JSON.stringify(realm) } },
    ),
  );
const presetRoles = (preset: string): string[] =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { PRESETS } from '${scriptUrl}'; console.log(JSON.stringify(PRESETS[process.env.PRESET].roles));`,
      ],
      { encoding: 'utf8', env: { ...process.env, PRESET: preset } },
    ),
  );

describe('configuration', () => {
  describe('backfill-realm-security.mjs', () => {
    const compliant = {
      eventsEnabled: true,
      adminEventsEnabled: true,
      eventsExpiration: 90 * 86400,
      bruteForceProtected: true,
    };

    it('sets the same brute force thresholds as new realms get', () => {
      const changes = planBackfill({ ...compliant, bruteForceProtected: false });
      const {
        bruteForceProtected,
        permanentLockout,
        failureFactor,
        waitIncrementSeconds,
        maxFailureWaitSeconds,
        maxDeltaTimeSeconds,
      } = createRealmSecurityConfig();

      expect(changes).toMatchObject({
        bruteForceProtected,
        permanentLockout,
        failureFactor,
        waitIncrementSeconds,
        maxFailureWaitSeconds,
        maxDeltaTimeSeconds,
      });
    });

    it('leaves a realm that matches untouched', () => {
      expect(planBackfill(compliant)).toEqual({});
    });

    it('turns event logging on', () => {
      expect(planBackfill({ ...compliant, eventsEnabled: false, adminEventsEnabled: false })).toEqual({
        eventsEnabled: true,
        adminEventsEnabled: true,
      });
    });

    it('does not touch an unset retention or admin event details', () => {
      const changes = planBackfill({ ...compliant, eventsExpiration: undefined, adminEventsDetailsEnabled: false });

      expect(changes).toEqual({});
    });

    it('raises a retention below 90 days and keeps a longer one', () => {
      expect(planBackfill({ ...compliant, eventsExpiration: 30 * 86400 })).toEqual({ eventsExpiration: 90 * 86400 });
      expect(planBackfill({ ...compliant, eventsExpiration: 365 * 86400 })).toEqual({});
    });

    it('keeps the thresholds of a realm that already has brute force detection', () => {
      expect(planBackfill({ ...compliant, failureFactor: 30, permanentLockout: true })).toEqual({});
    });
  });

  describe('MEMBERSHIP_READER_REALM_ROLES', () => {
    it('lets the membership reader find a client by its client ID', () => {
      // Keycloak lists only the clients the caller may view, so with query-clients alone the lookup finds none.
      expect(MEMBERSHIP_READER_REALM_ROLES).toEqual(['view-users', 'view-clients']);
    });

    it('matches the membership-reader preset of setup-realm-scopes.mjs', () => {
      expect(presetRoles('membership-reader')).toEqual(MEMBERSHIP_READER_REALM_ROLES);
    });
  });

  describe('WORKSPACE_REGISTRAR_REALM_ROLES', () => {
    it('matches the unified-workspace-registrar preset of setup-realm-scopes.mjs', () => {
      expect(presetRoles('unified-workspace-registrar')).toEqual(WORKSPACE_REGISTRAR_REALM_ROLES);
    });
  });

  describe('REALM_PERMISSIONS_MONITOR_REALM_ROLES', () => {
    it('matches the realm-permissions-monitor preset of setup-realm-scopes.mjs', () => {
      expect(presetRoles('realm-permissions-monitor')).toEqual(REALM_PERMISSIONS_MONITOR_REALM_ROLES);
    });
  });

  describe('createTenantRealmAdminScopes', () => {
    const realmScope = {
      name: 'realm-abc-all',
      attachTo: 'tenant-realm-admin',
      clientRoles: [{ client: 'abc-realm', roles: '*' }],
    };

    it('fills in the realm in the named scopes', () => {
      expect(createTenantRealmAdminScopes(['realm-{realm}-all'], 'abc', 'tenant-realm-admin')).toEqual([realmScope]);
    });

    it('throws for a scope that is not defined', () => {
      expect(() => createTenantRealmAdminScopes(['missing-{realm}'], 'abc', 'tenant-realm-admin')).toThrow(
        "Scope 'missing-{realm}' isn't defined.",
      );
    });

    it('lists every predefined scope of a realm', () => {
      expect(createAllTenantRealmAdminScopes('abc', 'tenant-realm-admin')).toEqual([realmScope]);
    });
  });

  describe('createFormAppClientConfigs', () => {
    const hosts = { FORM_APP_HOST: process.env.FORM_APP_HOST, FORM_ADMIN_APP_HOST: process.env.FORM_ADMIN_APP_HOST };
    // The environment is read once when the module loads, so each case loads the module again.
    const load = (env: Record<string, string>): typeof import('./configuration') => {
      let loaded: typeof import('./configuration');
      jest.isolateModules(() => {
        Object.assign(process.env, env);
        loaded = jest.requireActual('./configuration');
      });
      return loaded;
    };

    afterEach(() => {
      Object.assign(process.env, hosts);
    });

    it('creates both clients when both hosts are set', () => {
      const { clients, missingHosts } = load({}).createFormAppClientConfigs();

      expect(clients.map(({ clientId }) => clientId)).toEqual([
        'urn:ads:platform:form-app',
        'urn:ads:platform:form-admin-app',
      ]);
      expect(missingHosts).toEqual([]);
    });

    it('strips a trailing slash from a host, so the redirect URIs and web origins match the app', () => {
      const { clients } = load({
        FORM_APP_HOST: 'https://form.example.test/',
        FORM_ADMIN_APP_HOST: 'https://form-admin.example.test//',
      }).createFormAppClientConfigs();

      expect(clients.map(({ redirectUris, webOrigins }) => ({ redirectUris, webOrigins }))).toEqual([
        { redirectUris: ['https://form.example.test/*'], webOrigins: ['https://form.example.test'] },
        {
          redirectUris: [
            'https://form-admin.example.test/auth/callback*',
            'https://form-admin.example.test/silent-check-sso.html',
          ],
          webOrigins: ['https://form-admin.example.test'],
        },
      ]);
    });

    it('leaves out the client of an app whose host is not set, so no client redirects to a default host', () => {
      const { clients, missingHosts } = load({ FORM_APP_HOST: '' }).createFormAppClientConfigs();

      expect(clients.map(({ clientId }) => clientId)).toEqual(['urn:ads:platform:form-admin-app']);
      expect(missingHosts).toEqual(['FORM_APP_HOST']);
    });
  });
});
