import { adspId, ServiceDirectory, TokenProvider } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import * as http from 'http';
import { close, listen } from '../testing/helpers';
import { createCatalogueSource, createRegistrySource, createTenantSource, limitRequestTime } from './sources';

interface Received {
  url: string;
  headers: http.IncomingHttpHeaders;
}

describe('sources', () => {
  let server: http.Server;
  let received: Received[];
  let reply: (res: http.ServerResponse) => void;
  let directory: ServiceDirectory;
  const tokenProvider = { getAccessToken: jest.fn(async () => 'token') } as unknown as TokenProvider;

  beforeEach(async () => {
    received = [];
    server = http.createServer((req, res) => {
      received.push({ url: req.url, headers: req.headers });
      reply(res);
    });
    const port = await listen(server);
    directory = {
      getServiceUrl: jest.fn(async () => new URL(`http://127.0.0.1:${port}/`)),
      getResourceUrl: jest.fn(),
    } as unknown as ServiceDirectory;
  });

  afterEach(async () => {
    await close(server);
  });

  const json = (status: number, body: unknown, headers: http.OutgoingHttpHeaders = {}) => {
    reply = (res) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
  };

  describe('registry', () => {
    it('reads the registry with the service account token', async () => {
      json(200, { revision: 3, registrations: [] }, { etag: 'W/"abc"' });

      const read = await createRegistrySource(directory, tokenProvider).read(undefined);

      expect(received[0].url).toBe('/api/application-registration/v1/registry');
      expect(received[0].headers.authorization).toBe('Bearer token');
      expect(read).toEqual({ changed: true, etag: 'W/"abc"', body: { revision: 3, registrations: [] } });
    });

    it('sends no If-None-Match without an etag', async () => {
      json(200, { revision: 3, registrations: [] });

      await createRegistrySource(directory, tokenProvider).read(undefined);

      expect(received[0].headers['if-none-match']).toBeUndefined();
    });

    it('sends the etag and reports a 304 as unchanged', async () => {
      reply = (res) => {
        res.writeHead(304);
        res.end();
      };

      const read = await createRegistrySource(directory, tokenProvider).read('W/"abc"');

      expect(received[0].headers['if-none-match']).toBe('W/"abc"');
      expect(read).toEqual({ changed: false });
    });

    it('rejects on any other status', async () => {
      json(403, { errorMessage: 'forbidden' });

      await expect(createRegistrySource(directory, tokenProvider).read(undefined)).rejects.toThrow();
    });
  });

  describe('catalogue', () => {
    it('reads the active catalogue revision', async () => {
      json(200, {
        latest: { revision: 4, configuration: { groups: [], permissions: [], lastChange: { userId: '4' } } },
        active: {
          revision: 3,
          lastUpdated: '2026-12-14T10:00:00.000Z',
          configuration: { groups: [], permissions: [] },
        },
      });

      const read = await createCatalogueSource(directory, tokenProvider).read();

      const url = new URL(received[0].url, 'http://localhost');
      expect(url.pathname.endsWith('/v2/configuration/platform/permission-catalogue')).toBe(true);
      expect(url.searchParams.has('core')).toBe(true);
      expect(read).toEqual({
        revision: 3,
        lastUpdated: '2026-12-14T10:00:00.000Z',
        catalogue: { groups: [], permissions: [] },
      });
    });

    it('reports no active catalogue revision as null', async () => {
      json(200, { latest: { revision: 4, configuration: { groups: [], permissions: [] } } });

      const read = await createCatalogueSource(directory, tokenProvider).read();

      expect(read).toEqual({ revision: null, lastUpdated: null, catalogue: undefined });
    });
  });

  describe('request time', () => {
    const defaultTimeout = axios.defaults.timeout;

    afterEach(() => {
      axios.defaults.timeout = defaultTimeout;
    });

    it('fails a registry read that gets no answer within the limit', async () => {
      reply = () => undefined;
      limitRequestTime(100);

      await expect(createRegistrySource(directory, tokenProvider).read(undefined)).rejects.toThrow(/timeout/);
    });

    it('fails a catalogue read that gets no answer within the limit', async () => {
      reply = () => undefined;
      limitRequestTime(100);

      await expect(createCatalogueSource(directory, tokenProvider).read()).rejects.toThrow(/timeout/);
    });
  });

  describe('tenants', () => {
    it('maps tenants to their ID and realm', async () => {
      const tenantService = {
        getTenants: jest.fn(async () => [
          { id: adspId`urn:ads:platform:tenant-service:v2:/tenants/t1`, name: 'Demo', realm: 'Demo-Realm' },
        ]),
      };

      const tenants = await createTenantSource(tenantService).read();

      expect(tenants).toEqual([{ id: 'urn:ads:platform:tenant-service:v2:/tenants/t1', realm: 'Demo-Realm' }]);
    });
  });
});
