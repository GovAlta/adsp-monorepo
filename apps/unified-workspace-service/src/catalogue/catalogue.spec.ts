import type { RequestHandler } from 'express';
import * as request from 'supertest';
import { adspGet } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { createApp } from '../app';
import type { PlatformRole } from '../session/router';
import { testUser } from '../testing';
import { buildCatalogue } from './entries';

jest.mock('../adsp/client', () => ({
  ...jest.requireActual('../adsp/client'),
  getServiceToken: jest.fn().mockResolvedValue('service-token'),
  adspGet: jest.fn(),
}));

const signedInAs =
  (platformRole?: PlatformRole): RequestHandler =>
  (req, _res, next) => {
    if (platformRole) {
      req.user = testUser({ platformRole });
    }
    next();
  };

const directory = [
  { service: 'subscriber-app', url: 'https://subscriber.example', urn: 'urn:ads:platform:subscriber-app' },
  { service: 'status-app', url: 'https://status.example', urn: 'urn:ads:platform:status-app' },
  { service: 'form-admin-app', url: 'https://form-admin.example', urn: 'urn:ads:platform:form-admin-app' },
  { service: 'task-app', url: 'https://task.example', urn: 'urn:ads:platform:task-app' },
  { service: 'api-doc-service', url: 'https://api-docs.example', urn: 'urn:ads:platform:api-doc-service' },
  { service: 'access-service', url: 'https://access.example', urn: 'urn:ads:platform:access-service' },
  { service: 'form-service', url: 'https://form-service.example', urn: 'urn:ads:platform:form-service' },
  { service: 'form-service:v1', url: 'https://form-service.example/v1', urn: 'urn:ads:platform:form-service:v1' },
  { service: 'new-service', url: 'https://new-service.example', urn: 'urn:ads:platform:new-service' },
];

const idsOf = (entries: Array<{ id: string }>) => entries.map((entry) => entry.id);

describe('service catalogue', () => {
  const originalGrafana = process.env.GRAFANA_URL;
  const originalRabbit = process.env.RABBITMQ_URL;

  beforeAll(async () => {
    jest.mocked(adspGet).mockResolvedValueOnce(directory);
    await loadDirectory('https://directory.example');
  });

  afterEach(() => {
    if (originalGrafana === undefined) delete process.env.GRAFANA_URL;
    else process.env.GRAFANA_URL = originalGrafana;
    if (originalRabbit === undefined) delete process.env.RABBITMQ_URL;
    else process.env.RABBITMQ_URL = originalRabbit;
  });

  describe('for a user without a platform role', () => {
    it('includes the apps meant for everyone', () => {
      expect(idsOf(buildCatalogue(false))).toEqual(expect.arrayContaining(['subscriber-app', 'status-app']));
    });

    it('includes the public documentation', () => {
      expect(idsOf(buildCatalogue(false))).toEqual(
        expect.arrayContaining(['docs-developer', 'docs-deployment', 'docs-architecture', 'api-doc-service']),
      );
    });

    it.each(['form-admin-app', 'task-app', 'form-service', 'new-service', 'keycloak-console', 'service-adoption'])(
      'leaves out %s',
      (id) => {
        expect(idsOf(buildCatalogue(false))).not.toContain(id);
      },
    );

    it('only returns entries meant for everyone', () => {
      expect(buildCatalogue(false).every((entry) => entry.access === 'everyone')).toBe(true);
    });

    it('never includes Grafana or RabbitMQ', () => {
      process.env.GRAFANA_URL = 'https://grafana.example';
      process.env.RABBITMQ_URL = 'https://rabbitmq.example';

      expect(idsOf(buildCatalogue(false))).not.toContain('grafana');
      expect(idsOf(buildCatalogue(false))).not.toContain('rabbitmq');
    });
  });

  describe('for a platform user', () => {
    it('includes everything meant for everyone', () => {
      expect(idsOf(buildCatalogue(true))).toEqual(expect.arrayContaining(idsOf(buildCatalogue(false))));
    });

    it.each(['form-admin-app', 'task-app', 'form-service', 'new-service', 'keycloak-console', 'service-adoption'])(
      'includes %s',
      (id) => {
        expect(idsOf(buildCatalogue(true))).toContain(id);
      },
    );

    it('links the Keycloak console from the directory', () => {
      const entry = buildCatalogue(true).find((e) => e.id === 'keycloak-console');

      expect(entry?.url).toBe('https://access.example/auth/admin');
    });

    it('links the workspace page for service adoption internally', () => {
      const entry = buildCatalogue(true).find((e) => e.id === 'service-adoption');

      expect(entry).toMatchObject({ url: '#adoption', internal: true });
    });

    it('describes a known service', () => {
      const entry = buildCatalogue(true).find((e) => e.id === 'form-service');

      expect(entry?.description).toBe('Build and manage digital forms.');
    });

    it('gives a service without a description a generic one', () => {
      const entry = buildCatalogue(true).find((e) => e.id === 'new-service');

      expect(entry?.description).toBe('ADSP platform service.');
    });

    it('lists each service once and skips versioned directory entries', () => {
      expect(buildCatalogue(true).filter((entry) => entry.id.startsWith('form-service'))).toHaveLength(1);
    });

    it('lists the API reference once, as documentation', () => {
      const entries = buildCatalogue(true).filter((entry) => entry.id === 'api-doc-service');

      expect(entries).toEqual([expect.objectContaining({ category: 'documentation' })]);
    });
  });

  describe('Grafana and RabbitMQ', () => {
    it('includes Grafana for platform users when a URL is configured', () => {
      process.env.GRAFANA_URL = 'https://grafana.example';

      expect(buildCatalogue(true).find((entry) => entry.id === 'grafana')?.url).toBe('https://grafana.example');
    });

    it('leaves Grafana out when no URL is configured', () => {
      delete process.env.GRAFANA_URL;

      expect(idsOf(buildCatalogue(true))).not.toContain('grafana');
    });

    it('ignores a Grafana URL that is not https', () => {
      process.env.GRAFANA_URL = 'http://grafana.example';

      expect(idsOf(buildCatalogue(true))).not.toContain('grafana');
    });

    it('includes RabbitMQ for platform users when a URL is configured', () => {
      process.env.RABBITMQ_URL = 'https://rabbitmq.example';

      expect(idsOf(buildCatalogue(true))).toContain('rabbitmq');
    });
  });

  describe('GET /api/catalogue', () => {
    it('rejects a request without a signed-in user', async () => {
      const res = await request(createApp(signedInAs(), jest.fn())).get('/api/catalogue');

      expect(res.status).toBe(401);
    });

    it('gives a user without a platform role only the entries meant for everyone', async () => {
      const res = await request(createApp(signedInAs('none'), jest.fn())).get('/api/catalogue');

      expect(res.body.entries.every((entry: { access: string }) => entry.access === 'everyone')).toBe(true);
    });

    it('does not leak platform-only entries to a user without a platform role', async () => {
      const res = await request(createApp(signedInAs('none'), jest.fn())).get('/api/catalogue');

      expect(JSON.stringify(res.body)).not.toContain('form-admin.example');
    });

    it('gives a platform operator the platform entries', async () => {
      const res = await request(createApp(signedInAs('operator'), jest.fn())).get('/api/catalogue');

      expect(idsOf(res.body.entries)).toContain('form-admin-app');
    });

    it('gives a platform admin the platform entries', async () => {
      const res = await request(createApp(signedInAs('admin'), jest.fn())).get('/api/catalogue');

      expect(idsOf(res.body.entries)).toContain('keycloak-console');
    });

    it('does not let the response be cached', async () => {
      const res = await request(createApp(signedInAs('none'), jest.fn())).get('/api/catalogue');

      expect(res.headers['cache-control']).toBe('no-store');
    });
  });
});

describe('support link', () => {
  const original = process.env.BERNIE_ADSP_REQUEST_URL;

  afterEach(() => {
    if (original === undefined) delete process.env.BERNIE_ADSP_REQUEST_URL;
    else process.env.BERNIE_ADSP_REQUEST_URL = original;
  });

  const supportHref = async () => {
    const res = await request(createApp(signedInAs('none'), jest.fn())).get('/api/links');
    return res.body.groups.find((group: { id: string }) => group.id === 'support').links[0].href;
  };

  it('uses the configured request form', async () => {
    process.env.BERNIE_ADSP_REQUEST_URL = 'https://bernie.example/adsp-request';

    expect(await supportHref()).toBe('https://bernie.example/adsp-request');
  });

  it('falls back to Bernie when no request form is configured', async () => {
    delete process.env.BERNIE_ADSP_REQUEST_URL;

    expect(await supportHref()).toBe('https://bernie.gov.ab.ca');
  });

  it('ignores a request form URL that is not https', async () => {
    process.env.BERNIE_ADSP_REQUEST_URL = 'http://bernie.example/adsp-request';

    expect(await supportHref()).toBe('https://bernie.gov.ab.ca');
  });
});
