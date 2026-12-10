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
});
