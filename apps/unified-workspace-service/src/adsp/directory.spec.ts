import { adspGet } from './client';
import { findServiceUrl, loadDirectory, serviceUrl } from './directory';

jest.mock('./client', () => ({ adspGet: jest.fn() }));

describe('directory', () => {
  beforeEach(async () => {
    jest.mocked(adspGet).mockResolvedValue([
      {
        service: 'tenant-service:v2',
        url: 'https://tenant.example/api/tenant/v2',
        urn: 'urn:ads:platform:tenant-service:v2',
      },
      { service: 'not-platform', url: 'https://other.example', urn: 'urn:ads:other:not-platform' },
      { service: 'plain-http', url: 'http://plain.example', urn: 'urn:ads:platform:plain-http' },
    ]);
    await loadDirectory('https://directory.example');
  });

  it('reads the platform entries from the directory', () => {
    expect(adspGet).toHaveBeenCalledWith('https://directory.example/directory/v2/namespaces/platform/entries');
    expect(serviceUrl('tenant-service:v2')).toBe('https://tenant.example/api/tenant/v2');
  });

  it('ignores entries outside the platform namespace or not on https', () => {
    expect(findServiceUrl('not-platform')).toBeUndefined();
    expect(findServiceUrl('plain-http')).toBeUndefined();
  });

  it('fails loudly when a needed service is missing', () => {
    expect(() => serviceUrl('audit-service:v1')).toThrow('No directory entry for audit-service:v1');
  });
});
