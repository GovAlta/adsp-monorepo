import * as express from 'express';
import * as fs from 'node:fs';
import * as request from 'supertest';
import { environment } from '../environments/environment';
import { createSessionRouter, getPlatformRole } from './router';

const CLIENT_ID = 'urn:ads:platform:unified-workspace-app';

describe('platform role outside OpenShift', () => {
  it.each([
    [['platform-admin'], 'admin'],
    [['platform-operator'], 'operator'],
    [[], 'none'],
  ])('gives client roles %j the platform role %s', async (clientRoles, expected) => {
    const roles = clientRoles.map((role) => `${CLIENT_ID}:${role}`);

    expect(await getPlatformRole('pat@gov.ab.ca', roles)).toBe(expected);
  });

  it("ignores the same role name on another client and the prototype's realm roles", async () => {
    const roles = ['other-client:platform-admin', 'platform:tenant-admin', 'platform:operator'];

    expect(await getPlatformRole('pat@gov.ab.ca', roles)).toBe('none');
  });

  it("doesn't try the cluster again on every request after RoleBindings couldn't be read", async () => {
    const readFileSync = jest.spyOn(fs, 'readFileSync');
    let isolatedGetPlatformRole: typeof getPlatformRole = getPlatformRole;
    jest.isolateModules(() => {
      isolatedGetPlatformRole = jest.requireActual('./router').getPlatformRole;
    });

    await isolatedGetPlatformRole('pat@gov.ab.ca', []);
    const readsAfterFirst = readFileSync.mock.calls.length;
    await isolatedGetPlatformRole('pat@gov.ab.ca', [`${CLIENT_ID}:platform-admin`]);

    expect(readsAfterFirst).toBeGreaterThan(0);
    expect(readFileSync.mock.calls.length).toBe(readsAfterFirst);
    readFileSync.mockRestore();
  });
});

describe('GET /api/session', () => {
  function createApp(signedIn: boolean) {
    const app = express();
    app.use((req, _res, next) => {
      if (signedIn) {
        req.user = { id: 'user-1', email: 'pat@gov.ab.ca', roles: [], platformRole: 'none', token: 't' };
      }
      next();
    });
    app.use('/api/session', createSessionRouter());
    return app;
  }

  it.each([true, false])("gives the app Keycloak's cookie check (signed in: %s)", async (signedIn) => {
    const res = await request(createApp(signedIn)).get('/api/session');

    expect(res.body.cookieCheckUrl).toBe(
      `${environment.KEYCLOAK_ISSUER}/protocol/openid-connect/3p-cookies/step1.html`,
    );
  });

  it("describes the signed-in user from the forwarded token's claims", async () => {
    const res = await request(createApp(true)).get('/api/session');

    expect(res.body).toMatchObject({ authenticated: true, user: { sub: 'user-1', email: 'pat@gov.ab.ca' } });
  });
});
