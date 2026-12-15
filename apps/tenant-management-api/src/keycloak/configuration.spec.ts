import { execFileSync } from 'child_process';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { MEMBERSHIP_READER_REALM_ROLES, WORKSPACE_REGISTRAR_REALM_ROLES } from './configuration';

// tools/keycloak/setup-realm-scopes.mjs keeps its own copy of the roles for realms that already exist. It's plain ESM
// run by node, so it's read in a child process instead of through Jest's transform.
const scriptUrl = pathToFileURL(path.resolve(__dirname, '../../../../tools/keycloak/setup-realm-scopes.mjs')).href;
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

    it('leaves out the client of an app whose host is not set, so no client redirects to a default host', () => {
      const { clients, missingHosts } = load({ FORM_APP_HOST: '' }).createFormAppClientConfigs();

      expect(clients.map(({ clientId }) => clientId)).toEqual(['urn:ads:platform:form-admin-app']);
      expect(missingHosts).toEqual(['FORM_APP_HOST']);
    });
  });
});
