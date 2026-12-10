import { createEnvironment } from './environment';

describe('environment', () => {
  const secrets = {
    CLIENT_SECRET: 'client-secret',
    SESSION_SECRET: 'session-secret-value',
    STORE_SECRET: 'store-secret-value',
    SECRET_SALT: 'secret-salt-value',
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('accepts secrets of at least 16 characters', () => {
    const onInvalid = jest.fn();

    const environment = createEnvironment(secrets, onInvalid);

    expect(onInvalid).not.toHaveBeenCalled();
    expect(environment.SESSION_SECRET).toBe('session-secret-value');
  });

  it('refuses a short or missing secret', () => {
    const onInvalid = jest.fn();

    createEnvironment(
      { CLIENT_SECRET: 'client-secret', SESSION_SECRET: 'short', STORE_SECRET: 'store-secret-value' },
      onInvalid,
    );

    const errors = onInvalid.mock.calls[0][0];
    expect(Object.keys(errors).sort()).toEqual(['SECRET_SALT', 'SESSION_SECRET']);
    expect(errors.SESSION_SECRET.message).toBe('must be at least 16 characters');
  });

  it('stops with the names and reasons of invalid settings, never their values', () => {
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    createEnvironment({ ...secrets, SESSION_SECRET: 'too-short-value' });

    expect(exit).toHaveBeenCalledWith(1);
    const message = error.mock.calls[0][0] as string;
    expect(message).toContain('SESSION_SECRET: must be at least 16 characters');
    expect(message).not.toContain('too-short-value');
  });
});
