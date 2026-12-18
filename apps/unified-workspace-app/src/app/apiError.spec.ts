import { responseError, SERVICE_UNAVAILABLE_MESSAGE, SESSION_EXPIRED_MESSAGE } from './apiError';

const failed = (status: number, body: () => Promise<unknown>) => ({ ok: false, status, json: body }) as Response;

describe('responseError', () => {
  it('tells the user their session has expired on a 401, even when the body is not JSON', async () => {
    const message = await responseError(failed(401, () => Promise.reject(new SyntaxError('Unexpected token U'))));

    expect(message).toBe(SESSION_EXPIRED_MESSAGE);
  });

  it('uses the error message of the response', async () => {
    expect(await responseError(failed(403, async () => ({ error: 'Platform admin or operator role required.' })))).toBe(
      'Platform admin or operator role required.',
    );
  });

  it('falls back to the status for a client error without a message', async () => {
    expect(await responseError(failed(404, async () => ({})))).toBe('HTTP 404');
    expect(await responseError(failed(400, () => Promise.reject(new Error('not JSON'))))).toBe('HTTP 400');
  });

  it.each([500, 502, 503, 504])(
    'says the service is unavailable for a %s without a message, whatever the body',
    async (status) => {
      expect(await responseError(failed(status, async () => ({})))).toBe(SERVICE_UNAVAILABLE_MESSAGE);
      expect(await responseError(failed(status, () => Promise.reject(new Error('not JSON'))))).toBe(
        SERVICE_UNAVAILABLE_MESSAGE,
      );
    },
  );

  it('keeps the message of a server error that has one', async () => {
    expect(await responseError(failed(502, async () => ({ error: 'Failed to fetch announcements' })))).toBe(
      'Failed to fetch announcements',
    );
  });
});
