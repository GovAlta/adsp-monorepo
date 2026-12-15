import * as http from 'http';
import * as net from 'net';
import type { Authorize, Decision } from './authorization/authorizer';
import { close, listen, Proxy, readBody, send, startProxy, startUpstream, Upstream } from './testing/helpers';

const PUBLIC_HOST = 'file-service.adsp-dev.gov.ab.ca';

describe('createProxyServer', () => {
  const servers: http.Server[] = [];

  async function upstream(handler: http.RequestListener, name?: string): Promise<Upstream> {
    const started = await startUpstream(handler, name);
    servers.push(started.server);
    return started;
  }

  async function proxy(entries: Parameters<typeof startProxy>[0], authorize?: Authorize): Promise<Proxy> {
    const started = await startProxy(entries, { authorize });
    servers.push(started.server);
    return started;
  }

  afterEach(async () => {
    await Promise.all(servers.splice(0).map(close));
  });

  it('forwards method, path, query, headers and body, and keeps Host', async () => {
    let seen: { method: string; url: string; headers: http.IncomingHttpHeaders; body: string };
    const target = await upstream(async (req, res) => {
      seen = { method: req.method, url: req.url, headers: req.headers, body: (await readBody(req)).toString() };
      res.end('ok');
    });
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    await send(port, {
      method: 'POST',
      path: '/file/v1/files?x=1',
      headers: { host: PUBLIC_HOST, authorization: 'Bearer t', 'x-custom': 'kept' },
      body: 'hello',
    });

    expect(seen.method).toBe('POST');
    expect(seen.url).toBe('/file/v1/files?x=1');
    expect(seen.headers.host).toBe(PUBLIC_HOST);
    expect(seen.headers.authorization).toBe('Bearer t');
    expect(seen.headers['x-custom']).toBe('kept');
    expect(seen.body).toBe('hello');
  });

  it('strips the marker that a caller sends', async () => {
    let seen: http.IncomingHttpHeaders;
    const target = await upstream((req, res) => {
      seen = req.headers;
      res.end('ok');
    });
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    await send(port, {
      path: '/file/v1/files',
      headers: { host: PUBLIC_HOST, authorization: 'Bearer t', 'X-ADSP-Authorization-Mode': 'registered' },
    });

    expect(seen['x-adsp-authorization-mode']).toBeUndefined();
    expect(seen.authorization).toBe('Bearer t');
  });

  it('strips the marker sent twice in mixed case', async () => {
    let seen: { headers: http.IncomingHttpHeaders; rawHeaders: string[] };
    const target = await upstream((req, res) => {
      seen = { headers: req.headers, rawHeaders: req.rawHeaders };
      res.end('ok');
    });
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    await new Promise<void>((resolve) => {
      const socket = net.connect(port, '127.0.0.1', () =>
        socket.write(
          `GET /file/v1/files HTTP/1.1\r\nHost: ${PUBLIC_HOST}\r\nx-adsp-authorization-mode: registered\r\n` +
            'X-ADSP-Authorization-MODE: registered\r\nConnection: close\r\n\r\n',
        ),
      );
      socket.on('data', () => undefined);
      socket.on('end', () => resolve());
    });

    expect(seen.headers['x-adsp-authorization-mode']).toBeUndefined();
    expect(seen.rawHeaders.map((name) => name.toLowerCase())).not.toContain('x-adsp-authorization-mode');
  });

  it('returns the upstream status, headers and body unchanged', async () => {
    const target = await upstream((_req, res) => {
      res.writeHead(201, {
        'set-cookie': ['a=1; Path=/', 'b=2; Path=/'],
        'access-control-allow-origin': 'https://a.example',
        location: '/file/v1/files/1',
        'content-type': 'text/plain',
      });
      res.end('created');
    });
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    const response = await send(port, { path: '/', headers: { host: PUBLIC_HOST } });

    expect(response.status).toBe(201);
    expect(response.headers['set-cookie']).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    expect(response.headers['access-control-allow-origin']).toBe('https://a.example');
    expect(response.headers.location).toBe('/file/v1/files/1');
    expect(response.body).toBe('created');
    for (const added of ['content-encoding', 'x-powered-by', 'strict-transport-security', 'x-frame-options']) {
      expect(response.headers).not.toHaveProperty(added);
    }
  });

  it('appends the peer to x-forwarded-for and keeps x-forwarded-proto https', async () => {
    let headers: http.IncomingHttpHeaders;
    const target = await upstream((req, res) => {
      headers = req.headers;
      res.end();
    });
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    await send(port, {
      path: '/',
      headers: { host: PUBLIC_HOST, 'x-forwarded-for': '198.51.100.1', 'x-forwarded-proto': 'https' },
    });

    expect(headers['x-forwarded-for']).toBe('198.51.100.1, 127.0.0.1');
    expect(headers['x-forwarded-proto']).toBe('https');
  });

  it('rejects an unknown host with 421 and does not call the upstream', async () => {
    const handler = jest.fn((_req: http.IncomingMessage, res: http.ServerResponse) => res.end());
    const target = await upstream(handler);
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    const response = await send(port, { path: '/file/v1/files', headers: { host: 'other.example' } });

    expect(response.status).toBe(421);
    expect(handler).not.toHaveBeenCalled();
  });

  it('rejects a request without a Host header with 421', async () => {
    const target = await upstream((_req, res) => res.end());
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    const raw = await new Promise<string>((resolve) => {
      const socket = net.connect(port, '127.0.0.1', () => socket.write('GET /file/v1/files HTTP/1.0\r\n\r\n'));
      let data = '';
      socket.on('data', (chunk) => (data += chunk));
      socket.on('end', () => resolve(data));
    });

    expect(raw.startsWith('HTTP/1.1 421')).toBe(true);
  });

  describe('with authorization', () => {
    const granted: Decision = {
      action: 'forward',
      marker: true,
      reason: 'granted',
      tenantId: 't1',
      clientId: 'forms-app',
      permissionId: 'form.read',
    };
    const decideAfter =
      (decision: Decision, ms = 0): Authorize =>
      () =>
        new Promise((resolve) => setTimeout(() => resolve(decision), ms));

    it('forwards with the marker for a granted decision', async () => {
      let seen: http.IncomingHttpHeaders;
      const target = await upstream((req, res) => {
        seen = req.headers;
        res.end('ok');
      });
      const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }], decideAfter(granted));

      await send(port, { path: '/form/v1/forms', headers: { host: PUBLIC_HOST } });

      expect(seen['x-adsp-authorization-mode']).toBe('registered');
    });

    it('forwards without the marker for a forward decision, even when the caller sent one', async () => {
      let seen: http.IncomingHttpHeaders;
      const target = await upstream((req, res) => {
        seen = req.headers;
        res.end('ok');
      });
      const { port } = await proxy(
        [{ hosts: [PUBLIC_HOST], upstream: target.upstream }],
        decideAfter({ action: 'forward', marker: false, reason: 'unregistered' }),
      );

      await send(port, {
        path: '/form/v1/forms',
        headers: { host: PUBLIC_HOST, 'x-adsp-authorization-mode': 'registered' },
      });

      expect(seen['x-adsp-authorization-mode']).toBeUndefined();
    });

    it("replies with the decision's status and message for a reject", async () => {
      const handler = jest.fn((_req: http.IncomingMessage, res: http.ServerResponse) => res.end('ok'));
      const target = await upstream(handler);
      const { port, logger } = await proxy(
        [{ hosts: [PUBLIC_HOST], upstream: target.upstream }],
        decideAfter({
          action: 'reject',
          status: 403,
          reason: 'permission-not-granted',
          tenantId: 't1',
          clientId: 'forms-app',
          permissionId: 'form.create',
        }),
      );

      const response = await send(port, {
        method: 'POST',
        path: '/form/v1/forms',
        headers: { host: PUBLIC_HOST, authorization: 'Bearer secret-token' },
      });

      expect(response.status).toBe(403);
      expect(response.headers['content-type']).toBe('application/json');
      expect(JSON.parse(response.body).errorMessage).toEqual(expect.any(String));
      expect(handler).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          status: 403,
          reason: 'permission-not-granted',
          tenantId: 't1',
          clientId: 'forms-app',
          permissionId: 'form.create',
        }),
      );
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('secret-token');
    });

    it('authorizes the same path that it forwards', async () => {
      const forwarded: string[] = [];
      const authorized: string[] = [];
      const target = await upstream((req, res) => {
        forwarded.push(req.url);
        res.end('ok');
      });
      const { port } = await proxy(
        [{ hosts: [PUBLIC_HOST], upstream: target.upstream }],
        async (_req, _method, path) => {
          authorized.push(path);
          return granted;
        },
      );

      for (const requestTarget of ['/file/v1/files/abc\\download', '/file/v1/files/abc#/download?x=1']) {
        await new Promise<void>((resolve) => {
          const socket = net.connect(port, '127.0.0.1', () =>
            socket.write(`GET ${requestTarget} HTTP/1.1\r\nHost: ${PUBLIC_HOST}\r\nConnection: close\r\n\r\n`),
          );
          socket.on('data', () => undefined);
          socket.on('end', () => resolve());
        });
      }

      expect(forwarded.map((url) => url.split('?')[0])).toEqual(authorized);
    });

    it('replies 503 when authorize throws', async () => {
      const target = await upstream((_req, res) => res.end('ok'));
      const { port, logger } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }], async () => {
        throw new Error('boom');
      });

      const response = await send(port, { path: '/form/v1/forms', headers: { host: PUBLIC_HOST } });

      expect(response.status).toBe(503);
      expect(logger.error).toHaveBeenCalled();
    });

    it('keeps the request body while it waits for the decision', async () => {
      let received: Buffer;
      const target = await upstream(async (req, res) => {
        received = await readBody(req);
        res.end('ok');
      });
      const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }], decideAfter(granted, 50));
      const body = Buffer.alloc(1024 * 1024, 7);

      const response = await send(port, {
        method: 'POST',
        path: '/form/v1/forms',
        headers: { host: PUBLIC_HOST },
        body,
      });

      expect(response.status).toBe(200);
      expect(received.equals(body)).toBe(true);
    });

    it('does not forward when the client leaves during the decision', async () => {
      const handler = jest.fn((_req: http.IncomingMessage, res: http.ServerResponse) => res.end('ok'));
      const target = await upstream(handler);
      const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }], decideAfter(granted, 100));

      await new Promise<void>((resolve) => {
        const socket = net.connect(port, '127.0.0.1', () => {
          socket.write(`GET /form/v1/forms HTTP/1.1\r\nHost: ${PUBLIC_HOST}\r\n\r\n`);
          setTimeout(() => {
            socket.destroy();
            resolve();
          }, 20);
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      const next = await send(port, { path: '/health', headers: { host: '10.128.0.9:3333' } });

      expect(handler).not.toHaveBeenCalled();
      expect(next.status).toBe(200);
    });
  });

  it('answers /health on a host that is not in the table', async () => {
    const target = await upstream((_req, res) => res.end());
    const started = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    const ready = await send(started.port, { path: '/health', headers: { host: '10.128.0.9:3333' } });
    started.setReady(false);
    const notReady = await send(started.port, { path: '/health', headers: { host: '10.128.0.9:3333' } });

    expect(ready.status).toBe(200);
    expect(JSON.parse(ready.body)).toEqual({ status: 'ok' });
    expect(notReady.status).toBe(503);
  });

  it('answers /live with 200 when the proxy is not ready', async () => {
    const target = await upstream((_req, res) => res.end());
    const started = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);
    started.setReady(false);

    const response = await send(started.port, { path: '/live', headers: { host: '10.128.0.9:3333' } });

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ status: 'ok' });
  });

  it('forwards /live on a table host', async () => {
    let path: string;
    const target = await upstream((req, res) => {
      path = req.url;
      res.end('service live');
    });
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    const response = await send(port, { path: '/live', headers: { host: PUBLIC_HOST } });

    expect(path).toBe('/live');
    expect(response.body).toBe('service live');
  });

  it('forwards /health on a table host', async () => {
    let path: string;
    const target = await upstream((req, res) => {
      path = req.url;
      res.end('service health');
    });
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    const response = await send(port, { path: '/health', headers: { host: PUBLIC_HOST } });

    expect(path).toBe('/health');
    expect(response.body).toBe('service health');
  });

  it('resolves each request on a keep-alive connection by its own Host', async () => {
    const seenByA: string[] = [];
    const seenByB: string[] = [];
    const a = await upstream((req, res) => {
      seenByA.push(req.headers.host);
      res.end('a');
    }, 'a-direct');
    const b = await upstream((req, res) => {
      seenByB.push(req.headers.host);
      res.end('b');
    }, 'b-direct');
    const { port } = await proxy([
      { hosts: ['a.example'], upstream: a.upstream },
      { hosts: ['b.example'], upstream: b.upstream },
    ]);
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });

    const first = await send(port, { path: '/', agent, headers: { host: 'a.example' } });
    const second = await send(port, { path: '/', agent, headers: { host: 'b.example' } });
    agent.destroy();

    expect([first.body, second.body]).toEqual(['a', 'b']);
    expect(seenByA).toEqual(['a.example']);
    expect(seenByB).toEqual(['b.example']);
  });

  it('returns 502 when the upstream refuses the connection', async () => {
    const closed = http.createServer();
    const closedPort = await listen(closed);
    await close(closed);
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: `http://file-service-direct:${closedPort}` }]);

    const response = await send(port, { path: '/', headers: { host: PUBLIC_HOST } });

    expect(response.status).toBe(502);
  });

  it('returns 504 when the upstream does not respond within timeoutMs', async () => {
    const target = await upstream(() => undefined);
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream, timeoutMs: 200 }]);

    const response = await send(port, { path: '/', headers: { host: PUBLIC_HOST } });

    expect(response.status).toBe(504);
  });

  it('logs target, method, path without query, status, duration and bytes, and never the token, cookie or query', async () => {
    const target = await upstream((_req, res) => res.end('12345'));
    const started = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    await send(started.port, {
      path: '/file/v1/files?token=secret',
      headers: { host: PUBLIC_HOST, authorization: 'Bearer secret', cookie: 'sid=secret' },
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(started.logger.info).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        target: `file-service-direct:${target.port}`,
        method: 'GET',
        path: '/file/v1/files',
        status: 200,
        bytes: 5,
        durationMs: expect.any(Number),
      }),
    );
    const everything = JSON.stringify([
      started.logger.info.mock.calls,
      started.logger.warn.mock.calls,
      started.logger.error.mock.calls,
    ]);
    expect(everything).not.toContain('secret');
  });
  function rawExchange(port: number, data: string, until: (received: string) => boolean): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1', () => socket.write(data));
      let received = '';
      socket.on('data', (chunk) => {
        received += chunk;
        if (until(received)) {
          socket.destroy();
          resolve(received);
        }
      });
      socket.on('end', () => resolve(received));
      socket.on('error', reject);
    });
  }

  it('forwards a chunked DELETE body as one request, so the body cannot become a second request', async () => {
    const seen: { url: string; body: string }[] = [];
    const target = await upstream(async (req, res) => {
      seen.push({ url: req.url, body: (await readBody(req)).toString() });
      res.end('ok');
    });
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);
    const smuggled = 'GET /smuggled HTTP/1.1\r\nHost: anything.example\r\nX-Forwarded-For: 203.0.113.99\r\n\r\n';

    await rawExchange(
      port,
      `DELETE /file/v1/files/1 HTTP/1.1\r\nHost: ${PUBLIC_HOST}\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n` +
        `${Buffer.byteLength(smuggled).toString(16)}\r\n${smuggled}\r\n0\r\n\r\n`,
      () => false,
    );
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(seen).toEqual([{ url: '/file/v1/files/1', body: smuggled }]);
  });

  it('keeps the client connection open across requests when the client sends no Connection header', async () => {
    const a = await upstream((_req, res) => res.end('a'), 'a-direct');
    const b = await upstream((_req, res) => res.end('b'), 'b-direct');
    const { port } = await proxy([
      { hosts: ['a.example'], upstream: a.upstream },
      { hosts: ['b.example'], upstream: b.upstream },
    ]);

    const received = await new Promise<string>((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1', () => socket.write('GET / HTTP/1.1\r\nHost: a.example\r\n\r\n'));
      let data = '';
      socket.on('data', (chunk) => {
        data += chunk;
        if (data.endsWith('\r\n\r\na')) {
          socket.write('GET / HTTP/1.1\r\nHost: b.example\r\n\r\n');
        } else if (data.endsWith('\r\n\r\nb')) {
          socket.destroy();
          resolve(data);
        }
      });
      socket.on('end', () => resolve(data));
      socket.on('error', reject);
    });

    expect(received.toLowerCase()).not.toContain('connection: close');
    expect(received.endsWith('\r\n\r\nb')).toBe(true);
  });

  it('does not forward hop-by-hop request headers', async () => {
    let headers: http.IncomingHttpHeaders;
    const target = await upstream((req, res) => {
      headers = req.headers;
      res.end();
    });
    const { port } = await proxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }]);

    await send(port, {
      path: '/',
      headers: {
        host: PUBLIC_HOST,
        connection: 'keep-alive, x-hop',
        'x-hop': 'secret-hop',
        'keep-alive': 'timeout=5',
        'proxy-connection': 'keep-alive',
        te: 'trailers',
        'x-end-to-end': 'kept',
      },
    });

    expect(headers['x-hop']).toBeUndefined();
    expect(headers['keep-alive']).toBeUndefined();
    expect(headers['proxy-connection']).toBeUndefined();
    expect(headers.te).toBeUndefined();
    expect(headers['x-end-to-end']).toBe('kept');
  });
});
