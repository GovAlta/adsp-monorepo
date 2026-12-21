import * as express from 'express';
import * as session from 'express-session';
import { createServer, IncomingHttpHeaders, Server } from 'http';
import { AddressInfo } from 'net';
import * as request from 'supertest';
import { Logger } from 'winston';
import * as WebSocket from 'ws';
import { createGrafanaProxy, createOpenHandler, setGrafanaIdentity, toHeaderValue } from './proxy';
import { createSessionMiddleware, SESSION_COOKIE } from './session';

const listen = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)),
  );
const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

describe('proxy', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const user = { sub: 'abc', login: 'core:abc', name: 'Tester' };
  const GATEWAY = 'https://tenant-metrics.example.gov.ab.ca';
  const forged = {
    'x-webauth-user': 'core:admin',
    'X-WEBAUTH-ROLE': 'Admin',
    'x-grafana-user': 'core:admin',
    'x-grafana-org-id': '2',
    'x-adsp-tenant': 'urn:ads:platform:tenant-service:v2:/tenants/other',
    authorization: 'Bearer forged',
    'x-forwarded-user': 'admin',
    'x-remote-user': 'admin',
  };

  describe('setGrafanaIdentity', () => {
    it('replaces forged identity headers with the signed-in user, as a Viewer', () => {
      const headers: IncomingHttpHeaders = { ...forged, accept: 'application/json' };

      setGrafanaIdentity(headers, user);

      expect(headers).toEqual({
        accept: 'application/json',
        'x-webauth-user': 'core:abc',
        'x-webauth-name': 'Tester',
        'x-webauth-role': 'Viewer',
      });
    });

    it("drops the gateway's session cookie and keeps Grafana's", () => {
      const withGrafana: IncomingHttpHeaders = { cookie: `${SESSION_COOKIE}=s%3Aabc; grafana_session=xyz` };
      const onlyGateway: IncomingHttpHeaders = { cookie: `${SESSION_COOKIE}=s%3Aabc` };

      setGrafanaIdentity(withGrafana, user);
      setGrafanaIdentity(onlyGateway, user);

      expect(withGrafana.cookie).toBe('grafana_session=xyz');
      expect(onlyGateway.cookie).toBeUndefined();
    });

    it('keeps header values printable ASCII', () => {
      expect(toHeaderValue('José Núñez')).toBe('Jose Nunez');
      expect(toHeaderValue('名前\r\nX-WEBAUTH-ROLE: Admin')).toBe('????X-WEBAUTH-ROLE: Admin');
    });
  });

  describe('createGrafanaProxy', () => {
    let grafana: Server;
    let wss: WebSocket.Server;
    let gateway: Server;
    let gatewayPort: number;
    let received: IncomingHttpHeaders[];
    let receivedUrls: string[];

    beforeAll(async () => {
      received = [];
      receivedUrls = [];
      grafana = createServer((req, res) => {
        received.push(req.headers);
        receivedUrls.push(req.url);
        res.setHeader('Set-Cookie', 'grafana_session=xyz');
        res.end('grafana');
      });
      wss = new WebSocket.Server({ server: grafana });
      wss.on('connection', (socket, req) => {
        received.push(req.headers);
        socket.on('message', (message) => socket.send(`echo:${message}`));
      });
      const grafanaPort = await listen(grafana);

      const app = express();
      const sessionMiddleware = createSessionMiddleware({
        store: new session.MemoryStore(),
        sessionSecret: 'secret',
        idleSeconds: 3600,
      });
      const proxy = createGrafanaProxy({
        logger: loggerMock,
        grafanaUrl: `http://127.0.0.1:${grafanaPort}`,
        gatewayUrl: GATEWAY,
        sessionMiddleware,
      });
      app.use(sessionMiddleware);
      // Stands in for the sign-in and the access check.
      app.post('/sign-in', (req, res) => {
        req.session.user = user;
        req.session.grants = [
          { tenantId: 'a1', name: 'Tenant A', realm: 'realm-a', checkedAt: Date.now(), expiresAt: Date.now() + 60000 },
        ];
        res.sendStatus(204);
      });
      app.use(proxy.web);
      gateway = createServer(app);
      gateway.on('upgrade', proxy.upgrade);
      gatewayPort = await listen(gateway);
    });

    afterAll(async () => {
      wss.close();
      await close(gateway);
      await close(grafana);
    });

    beforeEach(() => {
      received = [];
      receivedUrls = [];
    });

    async function sessionCookie() {
      const res = await request(gateway).post('/sign-in').expect(204);
      return [].concat(res.headers['set-cookie'])[0].split(';')[0] as string;
    }

    it('proxies a request as the signed-in user, whatever identity headers the browser sends', async () => {
      const cookie = await sessionCookie();

      const res = await request(gateway).get('/d/usage?orgId=1').set(forged).set('Cookie', cookie).expect(200);

      expect(res.text).toBe('grafana');
      expect(receivedUrls).toEqual(['/d/usage?orgId=1']);
      expect(received).toHaveLength(1);
      expect(received[0]).toEqual(
        expect.objectContaining({
          'x-webauth-user': 'core:abc',
          'x-webauth-name': 'Tester',
          'x-webauth-role': 'Viewer',
        }),
      );
      for (const name of [
        'x-grafana-user',
        'x-grafana-org-id',
        'x-adsp-tenant',
        'authorization',
        'x-forwarded-user',
        'x-remote-user',
      ]) {
        expect(received[0]).not.toHaveProperty(name);
      }
      expect(received[0].cookie).toBeUndefined();
      expect([].concat(res.headers['set-cookie'])).toEqual(expect.arrayContaining(['grafana_session=xyz']));
    });

    it('refuses a request without a session', async () => {
      await request(gateway).get('/d/usage').set(forged).expect(401);

      expect(received).toHaveLength(0);
    });

    it('proxies a WebSocket as the signed-in user, whatever identity headers the browser sends', async () => {
      const cookie = await sessionCookie();
      const client = new WebSocket(`ws://127.0.0.1:${gatewayPort}/api/live/ws`, {
        headers: { ...forged, cookie },
        origin: GATEWAY,
      });

      const reply = await new Promise<string>((resolve, reject) => {
        client.on('open', () => client.send('hi'));
        client.on('message', (message) => resolve(`${message}`));
        client.on('error', reject);
      });
      client.close();

      expect(reply).toBe('echo:hi');
      expect(received[0]).toEqual(
        expect.objectContaining({ 'x-webauth-user': 'core:abc', 'x-webauth-role': 'Viewer' }),
      );
      expect(received[0]).not.toHaveProperty('x-grafana-user');
      expect(received[0].cookie).toBeUndefined();
    });

    it('refuses a WebSocket from a page on another origin, even with a session', async () => {
      const cookie = await sessionCookie();
      const client = new WebSocket(`ws://127.0.0.1:${gatewayPort}/api/live/ws`, {
        headers: { cookie },
        origin: 'https://other.gov.ab.ca',
      });

      const status = await new Promise<number>((resolve) => {
        client.on('unexpected-response', (_req, res) => resolve(res.statusCode));
        client.on('error', () => resolve(0));
      });

      expect(status).toBe(403);
      expect(received).toHaveLength(0);
    });

    it('refuses a WebSocket without a session', async () => {
      const client = new WebSocket(`ws://127.0.0.1:${gatewayPort}/api/live/ws`, { headers: forged, origin: GATEWAY });

      const status = await new Promise<number>((resolve) => {
        client.on('unexpected-response', (_req, res) => resolve(res.statusCode));
        client.on('error', () => resolve(0));
      });

      expect(status).toBe(401);
      expect(received).toHaveLength(0);
    });

    it('answers 502 when Grafana is down', async () => {
      const app = express();
      app.use((req, _res, next) => {
        req.session = { user } as unknown as typeof req.session;
        next();
      });
      app.use(
        createGrafanaProxy({
          logger: loggerMock,
          grafanaUrl: 'http://127.0.0.1:1',
          gatewayUrl: GATEWAY,
          sessionMiddleware: (_req, _res, next) => next(),
        }).web,
      );

      await request(app).get('/d/usage').expect(502);
    });
  });

  describe('createOpenHandler', () => {
    function createApp() {
      const app = express();
      app.use((req, _res, next) => {
        req.session = {
          user,
          grants: ['a1', 'c3'].map((tenantId) => ({
            tenantId,
            name: tenantId,
            realm: tenantId,
            checkedAt: Date.now(),
            expiresAt: Date.now() + 60000,
          })),
        } as unknown as typeof req.session;
        next();
      });
      app.get('/gateway/open', createOpenHandler({ dashboardPath: '/d/tenant-usage/tenant-usage' }));
      return app;
    }

    it('opens the dashboard for a granted tenant, by ID or URN', async () => {
      const byId = await request(createApp()).get('/gateway/open?tenant=c3').expect(302);
      const byUrn = await request(createApp())
        .get(`/gateway/open?tenant=${encodeURIComponent('urn:ads:platform:tenant-service:v2:/tenants/c3')}`)
        .expect(302);

      expect(byId.headers.location).toBe('/d/tenant-usage/tenant-usage?var-tenant=c3');
      expect(byUrn.headers.location).toBe('/d/tenant-usage/tenant-usage?var-tenant=c3');
    });

    it('opens the dashboard for every granted tenant when none is chosen', async () => {
      const res = await request(createApp()).get('/gateway/open').expect(302);

      expect(res.headers.location).toBe('/d/tenant-usage/tenant-usage?var-tenant=a1&var-tenant=c3');
    });

    it('refuses a tenant the user has no grant for, so a link alone gives no access', async () => {
      await request(createApp()).get('/gateway/open?tenant=b2').set('Accept', 'text/html').expect(403);
      await request(createApp()).get('/gateway/open?tenant=').expect(403);
    });

    it('shows a browser a no-access page that says who gives access', async () => {
      const res = await request(createApp())
        .get('/gateway/open?tenant=b2')
        .set('Accept', 'text/html')
        .expect(403)
        .expect('Content-Type', /html/);

      expect(res.text).toContain('<h1>No access to tenant metrics</h1>');
      expect(res.text).toContain('Ask a tenant admin to give you the tenant-metrics-viewer role.');
      expect(res.text).toContain('href="/gateway/logout"');
    });
  });
});
