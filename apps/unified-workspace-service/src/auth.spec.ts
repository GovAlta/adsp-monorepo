import { generateKeyPairSync, type KeyObject } from 'crypto';
import * as express from 'express';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { createAuthenticate } from './auth';

const issuer = 'https://access.example/auth/realms/core';
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();

const sign = (payload: object, options: jwt.SignOptions = {}, key: KeyObject = keys.privateKey) =>
  jwt.sign(payload, key.export({ type: 'pkcs8', format: 'pem' }).toString(), {
    algorithm: 'RS256',
    issuer,
    keyid: 'k1',
    expiresIn: 300,
    ...options,
  });

function createApp() {
  const app = express();
  app.use(
    createAuthenticate({
      issuer,
      platformRoleClientId: 'urn:ads:platform:unified-workspace-app',
      getSigningKey: async () => publicPem,
    }),
  );
  app.get('/whoami', (req, res) => res.json(req.user ?? null));
  return app;
}

describe('createAuthenticate', () => {
  it('leaves requests without a token anonymous', async () => {
    const res = await request(createApp()).get('/whoami');

    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
  });

  it('sets the user from a valid core realm token, with realm and platform client roles', async () => {
    const token = sign({
      sub: 'user-1',
      name: 'Pat',
      email: 'pat@gov.ab.ca',
      realm_access: { roles: ['offline_access'] },
      resource_access: {
        'urn:ads:platform:unified-workspace-app': { roles: ['platform-admin'] },
        'urn:ads:platform:other': { roles: ['ignored'] },
      },
    });

    const res = await request(createApp()).get('/whoami').set('Authorization', `Bearer ${token}`);

    expect(res.body).toEqual({
      id: 'user-1',
      name: 'Pat',
      email: 'pat@gov.ab.ca',
      roles: ['offline_access', 'urn:ads:platform:unified-workspace-app:platform-admin'],
      platformRole: 'admin',
      isCore: true,
      token: expect.objectContaining({ bearer: token, sub: 'user-1' }),
    });
  });

  it.each([
    [['platform-admin', 'platform-operator'], 'admin'],
    [['platform-operator'], 'operator'],
    [[], 'none'],
  ])("gives the platform client's roles %j the platform role %s", async (clientRoles, platformRole) => {
    const token = sign({
      sub: 'user-1',
      resource_access: { 'urn:ads:platform:unified-workspace-app': { roles: clientRoles } },
    });

    const res = await request(createApp()).get('/whoami').set('Authorization', `Bearer ${token}`);

    expect(res.body.platformRole).toBe(platformRole);
  });

  it('ignores platform role names on other clients and in the realm', async () => {
    const token = sign({
      sub: 'user-1',
      realm_access: { roles: ['platform-admin'] },
      resource_access: { 'urn:ads:platform:other': { roles: ['platform-admin'] } },
    });

    const res = await request(createApp()).get('/whoami').set('Authorization', `Bearer ${token}`);

    expect(res.body.platformRole).toBe('none');
  });

  it.each([
    ['another issuer', () => sign({ sub: 'user-1' }, { issuer: 'https://access.example/auth/realms/tenant' })],
    ['an expired token', () => sign({ sub: 'user-1', iat: Math.floor(Date.now() / 1000) - 600 }, { expiresIn: 60 })],
    ['another signing key', () => sign({ sub: 'user-1' }, {}, otherKeys.privateKey)],
    ['a token that is not a JWT', () => 'not-a-token'],
  ])('refuses %s with 401', async (_case, makeToken) => {
    const res = await request(createApp()).get('/whoami').set('Authorization', `Bearer ${makeToken()}`);

    expect(res.status).toBe(401);
  });
});
