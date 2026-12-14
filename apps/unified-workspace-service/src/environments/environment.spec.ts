import { createEnvironment } from './environment';

describe('createEnvironment', () => {
  const valid = {
    NODE_ENV: 'production',
    DIRECTORY_URL: 'https://directory.example',
    KEYCLOAK_ISSUER: 'https://access.example/auth/realms/core',
    KEYCLOAK_ROOT_URL: 'https://access.example',
    KEYCLOAK_SERVICE_CLIENT_SECRET: 'service-secret-of-32-characters!',
  };

  const invalidNames = (env: NodeJS.ProcessEnv) => {
    const onInvalid = jest.fn();
    createEnvironment(env, onInvalid);
    return onInvalid.mock.calls.flatMap(([errors]) => Object.keys(errors));
  };

  it('accepts a complete configuration', () => {
    expect(invalidNames(valid)).toEqual([]);
  });

  it.each(['DIRECTORY_URL', 'KEYCLOAK_ISSUER', 'KEYCLOAK_ROOT_URL', 'KEYCLOAK_SERVICE_CLIENT_SECRET'])(
    'fails without %s',
    (name) => {
      expect(invalidNames({ ...valid, [name]: undefined })).toEqual([name]);
    },
  );

  it('registers audit actions unless told not to', () => {
    expect(createEnvironment(valid, jest.fn()).REGISTER_AUDIT_ACTIONS).toBe(true);
    expect(createEnvironment({ ...valid, REGISTER_AUDIT_ACTIONS: 'false' }, jest.fn()).REGISTER_AUDIT_ACTIONS).toBe(
      false,
    );
  });

  it.each(['', 'too-short'])('fails with a service client secret of "%s"', (value) => {
    expect(invalidNames({ ...valid, KEYCLOAK_SERVICE_CLIENT_SECRET: value })).toEqual([
      'KEYCLOAK_SERVICE_CLIENT_SECRET',
    ]);
  });

  it('fails with a directory URL that is not a URL', () => {
    expect(invalidNames({ ...valid, DIRECTORY_URL: '' })).toEqual(['DIRECTORY_URL']);
  });

  it('uses fixed secrets in tests', () => {
    const env = createEnvironment({ NODE_ENV: 'test' }, jest.fn());

    expect(env.KEYCLOAK_SERVICE_CLIENT_SECRET).toBe('KEYCLOAK_SERVICE_CLIENT_SECRET-for-testing-only');
  });
});
