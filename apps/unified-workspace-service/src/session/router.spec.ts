import * as express from 'express';
import * as request from 'supertest';
import { environment } from '../environments/environment';
import { testUser } from '../testing';
import { getServiceActorId } from '../adsp/client';
import { createSessionRouter } from './router';

jest.mock('../adsp/client');

describe('GET /api/session', () => {
  beforeEach(() => jest.mocked(getServiceActorId).mockResolvedValue('workspace-account'));

  function createApp(signedIn: boolean) {
    const app = express();
    app.use((req, _res, next) => {
      if (signedIn) {
        req.user = testUser();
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

  it("gives a signed-in user the workspace's own actor ID, so audit views can leave out its reads", async () => {
    const res = await request(createApp(true)).get('/api/session');

    expect(res.body.workspaceActorId).toBe('workspace-account');
  });

  it('still describes the session when the actor ID is unavailable', async () => {
    jest.mocked(getServiceActorId).mockRejectedValue(new Error('token request failed'));

    const res = await request(createApp(true)).get('/api/session');

    expect(res.body).toMatchObject({ authenticated: true });
    expect(res.body).not.toHaveProperty('workspaceActorId');
  });
});
