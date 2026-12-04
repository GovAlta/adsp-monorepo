import { HostTable, InvalidHostTableError } from './hostTable';

describe('HostTable', () => {
  const entry = {
    hosts: ['File-Service.adsp-dev.gov.ab.ca', 'file-service'],
    upstream: 'http://file-service-direct:3333',
  };

  it('resolves a host case-insensitively and ignores the port', () => {
    const table = HostTable.parse(JSON.stringify([entry]));

    expect(table.resolve('FILE-SERVICE.adsp-dev.gov.ab.ca')?.upstream.href).toBe('http://file-service-direct:3333/');
    expect(table.resolve('file-service:3333')?.upstream.href).toBe('http://file-service-direct:3333/');
  });

  it('ignores one trailing dot on the host', () => {
    const table = HostTable.parse(JSON.stringify([entry]));

    expect(table.resolve('file-service.')?.upstream.href).toBe('http://file-service-direct:3333/');
    expect(table.resolve('file-service.adsp-dev.gov.ab.ca.:443')?.upstream.href).toBe(
      'http://file-service-direct:3333/',
    );
  });

  it('uses a 960 second timeout by default', () => {
    const table = HostTable.parse(JSON.stringify([entry]));

    expect(table.resolve('file-service')?.timeoutMs).toBe(960000);
  });

  it('uses the configured timeout', () => {
    const table = HostTable.parse(JSON.stringify([{ ...entry, timeoutMs: 200 }]));

    expect(table.resolve('file-service')?.timeoutMs).toBe(200);
  });

  it('returns undefined for an unknown host', () => {
    const table = HostTable.parse(JSON.stringify([entry]));

    expect(table.resolve('other.example')).toBeUndefined();
  });

  it('returns undefined for a missing host', () => {
    const table = HostTable.parse(JSON.stringify([entry]));

    expect(table.resolve(undefined)).toBeUndefined();
    expect(table.resolve('')).toBeUndefined();
  });

  it('accepts an empty table', () => {
    expect(HostTable.parse('[]').size).toBe(0);
  });

  it('counts every host', () => {
    expect(HostTable.parse(JSON.stringify([entry])).size).toBe(2);
  });

  it.each([
    ['an upstream that is not a -direct Service', [{ hosts: ['a'], upstream: 'http://file-service:3333' }]],
    [
      'an upstream whose -direct is not in the first label',
      [{ hosts: ['a'], upstream: 'http://file-service.a-direct:3333' }],
    ],
    ['a non-http upstream', [{ hosts: ['a'], upstream: 'ftp://a-direct:21' }]],
    ['an https upstream', [{ hosts: ['a'], upstream: 'https://a-direct:3333' }]],
    ['an upstream that is not a URL', [{ hosts: ['a'], upstream: 'a-direct' }]],
    ['an entry with no hosts', [{ hosts: [], upstream: 'http://a-direct:3333' }]],
    ['an entry with a blank host', [{ hosts: [' '], upstream: 'http://a-direct:3333' }]],
    ['a host listed twice', [entry, { hosts: ['FILE-SERVICE'], upstream: 'http://b-direct:3333' }]],
    ['a non-positive timeout', [{ ...entry, timeoutMs: 0 }]],
    ['a non-integer timeout', [{ ...entry, timeoutMs: 1.5 }]],
    ['JSON that is not an array', { hosts: ['a'], upstream: 'http://a-direct:3333' }],
    ['an entry that is not an object', ['file-service']],
  ])('rejects %s', (_name, value) => {
    expect(() => HostTable.parse(JSON.stringify(value))).toThrow(InvalidHostTableError);
  });

  it('rejects malformed JSON', () => {
    expect(() => HostTable.parse('{')).toThrow(InvalidHostTableError);
  });
});
