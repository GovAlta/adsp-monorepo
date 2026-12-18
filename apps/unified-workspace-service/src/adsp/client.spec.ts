import { adspPost } from './client';

describe('adspPost', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('posts the body as JSON with the bearer token', async () => {
    fetchMock.mockResolvedValue({ ok: true });

    await adspPost('https://event.example/event/v1/events', { name: 'test' }, 'user-token');

    expect(fetchMock).toHaveBeenCalledWith(
      'https://event.example/event/v1/events',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer user-token' },
        body: JSON.stringify({ name: 'test' }),
      }),
    );
  });

  it('sends no authorization header without a token', async () => {
    fetchMock.mockResolvedValue({ ok: true });

    await adspPost('https://event.example/event/v1/events', {});

    expect(fetchMock.mock.calls[0][1].headers).toEqual({ 'Content-Type': 'application/json' });
  });

  it('does not require a JSON response body', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: () => Promise.reject(new Error('not JSON')) });

    await expect(adspPost('https://event.example/event/v1/events', {}, 'token')).resolves.toBeUndefined();
  });

  it('throws with the status and the start of the response when the call fails', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403, text: async () => 'x'.repeat(500) });

    const failure = adspPost('https://event.example/event/v1/events', {}, 'token');

    await expect(failure).rejects.toThrow(`returned HTTP 403: ${'x'.repeat(200)}`);
    await expect(failure).rejects.not.toThrow('x'.repeat(201));
  });

  it('still throws when the failure response has no readable body', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503, text: () => Promise.reject(new Error('closed')) });

    await expect(adspPost('https://event.example/event/v1/events', {}, 'token')).rejects.toThrow('HTTP 503');
  });
});

describe('getServiceActorId', () => {
  const token = (sub: string) => `header.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.signature`;

  it("reads the service account's ID from its token once", async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: token('workspace-account'), expires_in: 300 }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.resetModules();
    const { getServiceActorId } = await import('./client');

    await expect(getServiceActorId()).resolves.toBe('workspace-account');
    await expect(getServiceActorId()).resolves.toBe('workspace-account');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
