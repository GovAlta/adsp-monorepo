import { readCaller } from './caller';

const ISSUER_BASE = new URL('https://access.adsp-dev.gov.ab.ca/auth/realms/');
const TENANT_ISSUER = 'https://access.adsp-dev.gov.ab.ca/auth/realms/Demo-Realm';

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const tokenOf = (payload: Record<string, unknown>) =>
  `${base64url({ alg: 'RS256', typ: 'JWT' })}.${base64url(payload)}.signature`;

describe('readCaller', () => {
  it('forwards a request with no Authorization header', () => {
    expect(readCaller(undefined, ISSUER_BASE)).toEqual({ kind: 'forward', reason: 'no-token' });
  });

  it('forwards a request with another scheme', () => {
    expect(readCaller('Basic dXNlcjpwYXNz', ISSUER_BASE)).toEqual({ kind: 'forward', reason: 'no-token' });
  });

  it('reads the bearer scheme in any case', () => {
    const token = tokenOf({ iss: TENANT_ISSUER, azp: 'forms-app' });

    expect(readCaller(`bearer ${token}`, ISSUER_BASE).kind).toBe('tenant-realm');
  });

  it('forwards a token it cannot decode', () => {
    expect(readCaller('Bearer not-a-jwt', ISSUER_BASE)).toEqual({ kind: 'forward', reason: 'not-adsp' });
  });

  it('forwards a token from another issuer', () => {
    const token = tokenOf({ iss: 'https://login.example.com/realms/demo', azp: 'forms-app' });

    expect(readCaller(`Bearer ${token}`, ISSUER_BASE)).toEqual({ kind: 'forward', reason: 'not-adsp' });
  });

  it('treats a look-alike issuer as not ADSP', () => {
    for (const iss of [
      'https://access.adsp-dev.gov.ab.ca.evil.example/auth/realms/demo',
      'https://access.adsp-dev.gov.ab.ca/auth/realms/',
      'https://access.adsp-dev.gov.ab.ca/auth/realms/demo/extra',
    ]) {
      const token = tokenOf({ iss, azp: 'forms-app' });

      expect(readCaller(`Bearer ${token}`, ISSUER_BASE)).toEqual({ kind: 'forward', reason: 'not-adsp' });
    }
  });

  it('forwards a token with no azp', () => {
    const token = tokenOf({ iss: TENANT_ISSUER });

    expect(readCaller(`Bearer ${token}`, ISSUER_BASE)).toEqual({ kind: 'forward', reason: 'no-azp' });
  });

  it('forwards a core-realm token', () => {
    const token = tokenOf({ iss: 'https://access.adsp-dev.gov.ab.ca/auth/realms/core', azp: 'urn:ads:platform:x' });

    expect(readCaller(`Bearer ${token}`, ISSUER_BASE)).toEqual({ kind: 'forward', reason: 'core-realm' });
  });

  it('reads a tenant caller', () => {
    const token = tokenOf({
      iss: TENANT_ISSUER,
      azp: 'forms-app',
      resource_access: { 'forms-app': { roles: ['clerk', 'reviewer'] }, other: { roles: ['x'] } },
    });

    expect(readCaller(`Bearer ${token}`, ISSUER_BASE)).toEqual({
      kind: 'tenant-realm',
      realm: 'demo-realm',
      clientId: 'forms-app',
      roles: ['clerk', 'reviewer'],
      token,
    });
  });

  it('reads no roles when the token has none for its client', () => {
    const missing = tokenOf({ iss: TENANT_ISSUER, azp: 'forms-app' });
    const notList = tokenOf({
      iss: TENANT_ISSUER,
      azp: 'forms-app',
      resource_access: { 'forms-app': { roles: 'clerk' } },
    });

    expect(readCaller(`Bearer ${missing}`, ISSUER_BASE)).toMatchObject({ kind: 'tenant-realm', roles: [] });
    expect(readCaller(`Bearer ${notList}`, ISSUER_BASE)).toMatchObject({ kind: 'tenant-realm', roles: [] });
  });
});
