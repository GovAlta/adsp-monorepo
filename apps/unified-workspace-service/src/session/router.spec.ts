import * as jwt from 'jsonwebtoken';
import { extractClaims } from '../auth/oidc';
import { getPlatformRole } from './router';

const CLIENT_ID = 'urn:ads:platform:unified-workspace-app';

describe('platform role outside OpenShift', () => {
  beforeAll(() => {
    process.env.KEYCLOAK_AUDIENCE = CLIENT_ID;
  });

  const claimsWith = (clientRoles: string[], realmRoles: string[] = []) =>
    extractClaims(
      jwt.sign({ sub: 'user-1', email: 'pat@gov.ab.ca' }, 'secret'),
      jwt.sign(
        {
          sub: 'user-1',
          realm_access: { roles: realmRoles },
          resource_access: { [CLIENT_ID]: { roles: clientRoles }, 'other-client': { roles: ['platform-admin'] } },
        },
        'secret',
      ),
    );

  it("reads the workspace client's roles from the access token", () => {
    expect(claimsWith(['platform-admin'], ['offline_access']).roles).toEqual([
      'offline_access',
      `${CLIENT_ID}:platform-admin`,
    ]);
  });

  it.each([
    [['platform-admin'], 'admin'],
    [['platform-operator'], 'operator'],
    [[], 'none'],
  ])('gives client roles %j the platform role %s', async (clientRoles, expected) => {
    const { email, roles } = claimsWith(clientRoles);

    expect(await getPlatformRole(email ?? '', roles)).toBe(expected);
  });

  it("ignores the same role name on another client and the prototype's realm roles", async () => {
    const { email, roles } = claimsWith([], ['platform:tenant-admin', 'platform:operator']);

    expect(await getPlatformRole(email ?? '', roles)).toBe('none');
  });
});
