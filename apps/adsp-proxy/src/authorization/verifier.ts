import type { User } from '@abgov/adsp-service-sdk';
import type { IncomingMessage, ServerResponse } from 'http';
import * as passport from 'passport';

export type Verification = { ok: true; user: User } | { ok: false; reason: string };

export interface TokenVerifier {
  // Resolves { ok: false } for a bad, expired or wrongly signed token, and when the strategy cannot get the signing
  // key; passport-jwt reports both as a failure. Rejects only when the strategy errors.
  verify(req: IncomingMessage): Promise<Verification>;
}

const STRATEGY = 'tenant';

export function createTokenVerifier(strategy: passport.Strategy): TokenVerifier {
  const authenticator = new passport.Passport();
  authenticator.use(STRATEGY, strategy);

  return {
    verify: (req) =>
      new Promise<Verification>((resolve, reject) => {
        const authenticate = authenticator.authenticate(
          STRATEGY,
          { session: false },
          (err: unknown, user: User | false, info: unknown) => {
            if (err) {
              reject(err);
            } else if (user) {
              resolve({ ok: true, user });
            } else {
              resolve({ ok: false, reason: info instanceof Error ? info.message : String(info) });
            }
          },
        );
        authenticate(req, {} as ServerResponse, reject);
      }),
  };
}
