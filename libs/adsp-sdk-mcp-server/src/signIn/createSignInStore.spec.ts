import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createSignInStore } from './createSignInStore';
import { StoreUnavailableError } from './store';

describe('createSignInStore', () => {
  it('keeps sign-ins in this process when configured for memory, so no server is needed', async () => {
    const { store, close } = createSignInStore({ kind: 'memory' });

    await store.set('token:core:user-1', { accessToken: 'abc' }, 1000);

    await expect(store.get('token:core:user-1')).resolves.toEqual({ accessToken: 'abc' });
    await close();
  });

  it('reports the store as unavailable, rather than as empty, when the configured Redis is not there', async () => {
    const { store, connect, close } = createSignInStore({
      kind: 'redis',
      url: 'redis://127.0.0.1:1',
      keyPrefix: 'mcp:signin:',
    });
    connect();

    try {
      await expect(store.get('token:core:user-1')).rejects.toBeInstanceOf(StoreUnavailableError);
    } finally {
      await close();
    }
  });

  it('reads the ca certificate from the file the config names', async () => {
    const caFile = join(mkdtempSync(join(tmpdir(), 'cs5999-')), 'service-ca.crt');
    writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\nnot-a-real-one\n-----END CERTIFICATE-----\n');

    const { caCertificate, close } = createSignInStore({
      kind: 'redis',
      url: 'rediss://redis:6379',
      caCertificateFile: caFile,
      keyPrefix: 'mcp:signin:',
    });

    expect(caCertificate).toContain('BEGIN CERTIFICATE');
    await close();
  });

  it('says which file it could not read, so a bad ca path is not a silent plaintext fallback', () => {
    expect(() =>
      createSignInStore({
        kind: 'redis',
        url: 'rediss://redis:6379',
        caCertificateFile: '/no/such/service-ca.crt',
        keyPrefix: 'mcp:signin:',
      }),
    ).toThrow('/no/such/service-ca.crt');
  });
});
