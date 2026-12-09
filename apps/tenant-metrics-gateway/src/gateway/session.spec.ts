import { createKey, decrypt, encrypt } from './session';

describe('session encryption', () => {
  const key = createKey('store-secret-for-testing', 'salt-for-testing-only');
  const data = { user: { login: 'core:abc' }, tokens: { accessToken: 'access', expiresAt: 1 } };

  it('decrypts what it encrypted', () => {
    expect(decrypt(key, encrypt(key, data))).toEqual(data);
  });

  it('uses a new IV each time', () => {
    expect(encrypt(key, data)).not.toBe(encrypt(key, data));
  });

  it('refuses a changed value', () => {
    const [iv, tag, encrypted] = encrypt(key, data).split('.');
    const changed = Buffer.from(encrypted, 'base64url');
    changed[0] ^= 1;

    expect(() => decrypt(key, [iv, tag, changed.toString('base64url')].join('.'))).toThrow();
  });

  it('refuses a value encrypted with another key', () => {
    const otherKey = createKey('other-secret-for-testing', 'salt-for-testing-only');

    expect(() => decrypt(otherKey, encrypt(key, data))).toThrow();
  });
});
