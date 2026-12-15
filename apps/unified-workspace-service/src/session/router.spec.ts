import * as express from 'express';
import * as request from 'supertest';
import { environment } from '../environments/environment';
import { testUser } from '../testing';
import { createSessionRouter } from './router';

describe('GET /api/session', () => {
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
});
