import { adspId } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import { ConflictError } from '../errors';
import { ConfigurationClient } from './configurationClient';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

interface TestEntry {
  name: string;
  description: string;
}

describe('ConfigurationClient', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const directoryMock = {
    getServiceUrl: jest.fn(() => Promise.resolve(new URL('https://configuration/configuration/'))),
    getResourceUrl: jest.fn(),
  };
  const tokenProviderMock = { getAccessToken: jest.fn(() => Promise.resolve('token')) };
  const configurationUrl = 'https://configuration/configuration/v2/configuration/platform/test-service';
  const headers = { Authorization: 'Bearer token' };
  const entry: TestEntry = { name: 'test', description: 'Test entry' };

  let client: ConfigurationClient<Record<string, TestEntry>>;

  beforeEach(() => {
    axiosMock.get.mockReset();
    axiosMock.patch.mockReset();
    axiosMock.post.mockReset();
    axiosMock.delete.mockReset();
    client = new ConfigurationClient(directoryMock, tokenProviderMock, 'platform', 'test-service');
  });

  it('can get tenant configuration', async () => {
    axiosMock.get.mockResolvedValueOnce({ data: { test: entry } });

    const result = await client.getTenantConfiguration(tenantId);

    expect(result).toEqual({ test: entry });
    expect(axiosMock.get).toHaveBeenCalledWith(`${configurationUrl}/latest`, {
      headers,
      params: { tenantId: tenantId.toString() },
    });
  });

  it('can get core configuration', async () => {
    axiosMock.get.mockResolvedValueOnce({ data: null });

    const result = await client.getCoreConfiguration();

    expect(result).toEqual({});
    expect(axiosMock.get).toHaveBeenCalledWith(`${configurationUrl}/latest`, { headers, params: { core: '' } });
  });

  it('can get configuration for a different namespace and name', async () => {
    axiosMock.get.mockResolvedValueOnce({ data: { test: entry } });
    const other = new ConfigurationClient(directoryMock, tokenProviderMock, 'form-service', 'test-form');

    await other.getCoreConfiguration();

    expect(axiosMock.get).toHaveBeenCalledWith(
      'https://configuration/configuration/v2/configuration/form-service/test-form/latest',
      { headers, params: { core: '' } },
    );
  });

  it('can update entry', async () => {
    axiosMock.patch.mockResolvedValueOnce({ data: { latest: { configuration: { test: entry } } } });

    const result = await client.updateEntry(tenantId, 'test', entry);

    expect(result).toEqual({ test: entry });
    expect(axiosMock.patch).toHaveBeenCalledWith(
      configurationUrl,
      { operation: 'UPDATE', update: { test: entry } },
      { headers, params: { tenantId: tenantId.toString() } },
    );
  });

  it('can update several entries in one request', async () => {
    axiosMock.patch.mockResolvedValueOnce({ data: { latest: { configuration: { test: entry, other: entry } } } });

    const result = await client.updateEntries(tenantId, { test: entry, other: entry });

    expect(result).toEqual({ test: entry, other: entry });
    expect(axiosMock.patch).toHaveBeenCalledWith(
      configurationUrl,
      { operation: 'UPDATE', update: { test: entry, other: entry } },
      { headers, params: { tenantId: tenantId.toString() } },
    );
  });

  it('can delete entry', async () => {
    axiosMock.patch.mockResolvedValueOnce({ data: {} });

    const result = await client.deleteEntry(tenantId, 'test');

    expect(result).toEqual({});
    expect(axiosMock.patch).toHaveBeenCalledWith(
      configurationUrl,
      { operation: 'DELETE', property: 'test' },
      { headers, params: { tenantId: tenantId.toString() } },
    );
  });

  describe('document methods', () => {
    const registerUrl = 'https://configuration/configuration/v2/configuration/data-register/weekdays';
    const tenantParams = { tenantId: tenantId.toString() };
    let registerClient: ConfigurationClient<string[]>;

    beforeEach(() => {
      registerClient = new ConfigurationClient<string[]>(directoryMock, tokenProviderMock, 'data-register', 'weekdays');
    });

    it('gets the latest and active revisions of the document', async () => {
      const latest = { revision: 2, configuration: ['Monday', 'Tuesday'] };
      const active = { revision: 1, configuration: ['Monday'] };
      axiosMock.get.mockResolvedValueOnce({ data: { urn: 'urn:test', latest, active } });

      const result = await registerClient.getDocument(tenantId);

      expect(result).toEqual({ latest, active });
      expect(axiosMock.get).toHaveBeenCalledWith(registerUrl, { headers, params: tenantParams });
    });

    it('returns no revisions for a document that has never been written', async () => {
      axiosMock.get.mockResolvedValueOnce({ data: '' });

      const result = await registerClient.getDocument(tenantId);

      expect(result).toEqual({ latest: undefined, active: undefined });
    });

    it('replaces the document and returns the latest revision', async () => {
      const latest = { revision: 3, configuration: ['Wednesday'] };
      axiosMock.patch.mockResolvedValueOnce({ data: { latest } });

      const result = await registerClient.replaceConfiguration(tenantId, ['Wednesday']);

      expect(result).toEqual(latest);
      expect(axiosMock.patch).toHaveBeenCalledWith(
        registerUrl,
        { operation: 'REPLACE', configuration: ['Wednesday'] },
        { headers, params: tenantParams },
      );
    });

    it('sets the active revision', async () => {
      axiosMock.post.mockResolvedValueOnce({ data: {} });

      await registerClient.setActiveRevision(tenantId, 3);

      expect(axiosMock.post).toHaveBeenCalledWith(
        registerUrl,
        { operation: 'SET-ACTIVE-REVISION', revision: 3 },
        { headers, params: tenantParams },
      );
    });

    it('deletes the document', async () => {
      axiosMock.delete.mockResolvedValueOnce({ data: { deleted: true } });

      const result = await registerClient.deleteConfiguration(tenantId);

      expect(result).toBe(true);
      expect(axiosMock.delete).toHaveBeenCalledWith(registerUrl, { headers, params: tenantParams });
    });

    it('reports false when there was no document to delete', async () => {
      axiosMock.delete.mockResolvedValueOnce({ data: { deleted: false } });

      const result = await registerClient.deleteConfiguration(tenantId);

      expect(result).toBe(false);
    });
  });

  describe('core document methods', () => {
    const latest = { revision: 4, lastUpdated: '2026-12-10T16:20:00.123Z', configuration: { test: entry } };
    const httpError = (status: number) => Object.assign(new Error(`status ${status}`), { response: { status } });

    it('gets the latest and active revisions of the core document', async () => {
      axiosMock.get.mockResolvedValueOnce({ data: { latest, active: latest } });

      const result = await client.getCoreDocument();

      expect(result).toEqual({ latest, active: latest });
      expect(axiosMock.get).toHaveBeenCalledWith(configurationUrl, { headers, params: { core: '' } });
    });

    it('updates core entries without a tenant', async () => {
      axiosMock.patch.mockResolvedValueOnce({ data: { latest } });

      const result = await client.updateCoreEntries({ test: entry });

      expect(result).toEqual({ test: entry });
      expect(axiosMock.patch).toHaveBeenCalledWith(
        configurationUrl,
        { operation: 'UPDATE', update: { test: entry } },
        { headers, params: {} },
      );
    });

    it('creates a core revision with the precondition and returns the latest revision', async () => {
      axiosMock.post.mockResolvedValueOnce({ data: { latest: { ...latest, revision: 5 } } });

      const result = await client.createCoreRevision({
        configuration: { test: entry },
        expectedRevision: 4,
        expectedLastUpdated: latest.lastUpdated,
        setActive: true,
      });

      expect(result).toEqual({ ...latest, revision: 5 });
      expect(axiosMock.post).toHaveBeenCalledWith(
        configurationUrl,
        {
          operation: 'CREATE-REVISION',
          configuration: { test: entry },
          expectedRevision: 4,
          expectedLastUpdated: latest.lastUpdated,
          setActive: true,
        },
        { headers, params: {} },
      );
    });

    it('leaves out expectedLastUpdated when it is null', async () => {
      axiosMock.post.mockResolvedValueOnce({ data: { latest: { ...latest, revision: 0 } } });

      await client.createCoreRevision({
        configuration: { test: entry },
        expectedRevision: null,
        expectedLastUpdated: null,
        setActive: true,
      });

      expect(axiosMock.post.mock.calls[0][1]).toEqual({
        operation: 'CREATE-REVISION',
        configuration: { test: entry },
        expectedRevision: null,
        setActive: true,
      });
    });

    it('gives ConflictError for a 409 response', async () => {
      axiosMock.post.mockRejectedValueOnce(httpError(409));

      await expect(
        client.createCoreRevision({ configuration: {}, expectedRevision: 4, expectedLastUpdated: null, setActive: true }),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it('rethrows other errors', async () => {
      const error = httpError(500);
      axiosMock.post.mockRejectedValueOnce(error);

      await expect(
        client.createCoreRevision({ configuration: {}, expectedRevision: 4, expectedLastUpdated: null, setActive: true }),
      ).rejects.toBe(error);
    });

    it('sets the active revision of the core document', async () => {
      axiosMock.post.mockResolvedValueOnce({ data: { active: 5 } });

      await client.setCoreActiveRevision(5);

      expect(axiosMock.post).toHaveBeenCalledWith(
        configurationUrl,
        { operation: 'SET-ACTIVE-REVISION', revision: 5, forwardOnly: true },
        { headers, params: {} },
      );
    });
  });
});
