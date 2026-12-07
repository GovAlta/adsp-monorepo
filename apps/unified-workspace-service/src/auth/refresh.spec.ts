import type { Request, Response } from 'express';
import * as jwt from 'jsonwebtoken';
import { refreshTokens } from './oidc';
import { refreshAccessToken } from './refresh';

jest.mock('./oidc', () => ({ refreshTokens: jest.fn() }));

interface FakeSession {
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  destroy: jest.Mock;
}

describe('refreshAccessToken', () => {
  const tokenExpiringIn = (seconds: number) =>
    jwt.sign({ sub: 'user-1', exp: Math.floor(Date.now() / 1000) + seconds }, 'secret');

  const sessionWith = (tokens: Omit<FakeSession, 'destroy'>): FakeSession => ({
    ...tokens,
    destroy: jest.fn((done: () => void) => done()),
  });

  const run = (session: FakeSession) =>
    new Promise<void>((resolve) =>
      refreshAccessToken({ sessionID: 'session-1', session } as unknown as Request, {} as Response, () => resolve()),
    );

  beforeEach(() => {
    jest.mocked(refreshTokens).mockReset();
  });

  it('leaves a token that is still good', async () => {
    const accessToken = tokenExpiringIn(300);
    const session = sessionWith({ accessToken, refreshToken: 'refresh-1' });

    await run(session);

    expect(refreshTokens).not.toHaveBeenCalled();
    expect(session.accessToken).toBe(accessToken);
  });

  it('refreshes a token about to expire, keeping the ID token Keycloak left out', async () => {
    jest.mocked(refreshTokens).mockResolvedValue({ accessToken: 'access-2', refreshToken: 'refresh-2' });
    const session = sessionWith({ accessToken: tokenExpiringIn(10), refreshToken: 'refresh-1', idToken: 'id-1' });

    await run(session);

    expect(refreshTokens).toHaveBeenCalledWith('refresh-1');
    expect(session).toMatchObject({ accessToken: 'access-2', refreshToken: 'refresh-2', idToken: 'id-1' });
  });

  it('refreshes once for parallel requests on the same session', async () => {
    jest.mocked(refreshTokens).mockResolvedValue({ accessToken: 'access-2' });
    const tokens = { accessToken: tokenExpiringIn(10), refreshToken: 'refresh-1' };
    const first = sessionWith(tokens);
    const second = sessionWith(tokens);

    await Promise.all([run(first), run(second)]);

    expect(refreshTokens).toHaveBeenCalledTimes(1);
    expect(second.accessToken).toBe('access-2');
  });

  it('signs the user out when Keycloak refuses the refresh', async () => {
    jest.mocked(refreshTokens).mockRejectedValue(new Error('HTTP 400: invalid_grant'));
    const session = sessionWith({ accessToken: tokenExpiringIn(10), refreshToken: 'refresh-1' });

    await run(session);

    expect(session.destroy).toHaveBeenCalled();
  });
});
