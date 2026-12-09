import { createEnvironment } from './environment';

describe('createEnvironment', () => {
  const valid = {
    NODE_ENV: 'production',
    DIRECTORY_URL: 'https://directory.example',
    SESSION_SECRET: 'session-secret-of-32-characters!',
    KEYCLOAK_CLIENT_SECRET: 'client-secret-of-32-characters!!',
  };

  const invalidNames = (env: NodeJS.ProcessEnv) => {
    const onInvalid = jest.fn();
    createEnvironment(env, onInvalid);
    return onInvalid.mock.calls.flatMap(([errors]) => Object.keys(errors));
  };

  it('accepts a complete configuration', () => {
    expect(invalidNames(valid)).toEqual([]);
  });

  it.each(['DIRECTORY_URL', 'SESSION_SECRET', 'KEYCLOAK_CLIENT_SECRET'])('fails without %s', (name) => {
    expect(invalidNames({ ...valid, [name]: undefined })).toEqual([name]);
  });

  it.each(['', 'too-short'])('fails with a session secret of "%s"', (value) => {
    expect(invalidNames({ ...valid, SESSION_SECRET: value })).toEqual(['SESSION_SECRET']);
  });

  it('fails with an empty client secret', () => {
    expect(invalidNames({ ...valid, KEYCLOAK_CLIENT_SECRET: '' })).toEqual(['KEYCLOAK_CLIENT_SECRET']);
  });

  it('fails with a directory URL that is not a URL', () => {
    expect(invalidNames({ ...valid, DIRECTORY_URL: '' })).toEqual(['DIRECTORY_URL']);
  });

  it('uses fixed secrets in tests', () => {
    const env = createEnvironment({ NODE_ENV: 'test' }, jest.fn());

    expect(env.SESSION_SECRET).toBe('SESSION_SECRET-for-testing-only');
  });
});
