import { generateKeyPairSync } from 'crypto';
import type { IncomingMessage } from 'http';
import * as jwt from 'jsonwebtoken';
import { ExtractJwt, Strategy as JwtStrategy } from 'passport-jwt';
import { createTokenVerifier } from './verifier';

const keyPair = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

describe('createTokenVerifier', () => {
  const { publicKey, privateKey } = keyPair();
  const other = keyPair();

  const strategy = () =>
    new JwtStrategy(
      { jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(), secretOrKey: publicKey },
      (payload: { sub: string }, done) => done(null, { id: payload.sub } as unknown as Express.User),
    );
  const requestWith = (token?: string) =>
    ({ headers: token ? { authorization: `Bearer ${token}` } : {} }) as IncomingMessage;
  const sign = (sub: string, key = privateKey, options: jwt.SignOptions = {}) =>
    jwt.sign({ sub }, key, { algorithm: 'RS256', expiresIn: 300, ...options });

  it('verifies a valid token', async () => {
    const result = await createTokenVerifier(strategy()).verify(requestWith(sign('user-1')));

    expect(result).toEqual({ ok: true, user: { id: 'user-1' } });
  });

  it('rejects an expired token', async () => {
    const expired = jwt.sign({ sub: 'user-1', exp: Math.floor(Date.now() / 1000) - 60 }, privateKey, {
      algorithm: 'RS256',
    });

    const result = await createTokenVerifier(strategy()).verify(requestWith(expired));

    expect(result).toMatchObject({ ok: false });
  });

  it('rejects a token signed with another key', async () => {
    const result = await createTokenVerifier(strategy()).verify(requestWith(sign('user-1', other.privateKey)));

    expect(result).toMatchObject({ ok: false });
  });

  it('rejects a request with no token', async () => {
    const result = await createTokenVerifier(strategy()).verify(requestWith());

    expect(result).toMatchObject({ ok: false });
  });

  it('reports a key provider failure as a failed verification with its reason', async () => {
    const failingKeys = new JwtStrategy(
      {
        jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
        secretOrKeyProvider: (_req, _token, done) => done(new Error('jwks unavailable')),
      },
      (payload: { sub: string }, done) => done(null, { id: payload.sub } as unknown as Express.User),
    );

    const result = await createTokenVerifier(failingKeys).verify(requestWith(sign('user-1')));

    expect(result).toEqual({ ok: false, reason: 'jwks unavailable' });
  });

  it('rejects when the strategy errors', async () => {
    const erroring = new JwtStrategy(
      { jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(), secretOrKey: publicKey },
      (_payload, done) => done(new Error('lookup failed')),
    );

    await expect(createTokenVerifier(erroring).verify(requestWith(sign('user-1')))).rejects.toThrow('lookup failed');
  });

  it('verifies two tokens at the same time', async () => {
    // The key for user-1 arrives later, so the second verification finishes first.
    const delayedKeys = new JwtStrategy(
      {
        jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
        secretOrKeyProvider: (_req, token, done) => {
          const { sub } = jwt.decode(token) as { sub: string };
          setTimeout(() => done(null, publicKey), sub === 'user-1' ? 50 : 5);
        },
      },
      (payload: { sub: string }, done) => done(null, { id: payload.sub } as unknown as Express.User),
    );
    const verifier = createTokenVerifier(delayedKeys);
    const finished: string[] = [];

    const [first, second] = await Promise.all(
      ['user-1', 'user-2'].map((sub) =>
        verifier.verify(requestWith(sign(sub))).then((result) => {
          finished.push(sub);
          return result;
        }),
      ),
    );

    expect(finished).toEqual(['user-2', 'user-1']);
    expect(first).toEqual({ ok: true, user: { id: 'user-1' } });
    expect(second).toEqual({ ok: true, user: { id: 'user-2' } });
  });
});
