import * as http from 'http';
import * as net from 'net';
import { Server as SocketIoServer } from 'socket.io';
import { io as socketIoClient } from 'socket.io-client';
import * as WebSocket from 'ws';
import { close, listen, Proxy, send, startProxy, startUpstream, Upstream } from './testing/helpers';

const PUBLIC_HOST = 'file-service.adsp-dev.gov.ab.ca';
const MiB = 1024 * 1024;

function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => setTimeout(() => reject(new Error(`Timed out waiting for ${what}.`)), ms)),
  ]);
}

function deferred<T = void>() {
  let resolve: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('createProxyServer streaming and upgrades', () => {
  const servers: http.Server[] = [];

  async function upstream(handler: http.RequestListener): Promise<Upstream> {
    const started = await startUpstream(handler);
    servers.push(started.server);
    return started;
  }

  async function proxy(target: Upstream, hosts = [PUBLIC_HOST]): Promise<Proxy> {
    const started = await startProxy([{ hosts, upstream: target.upstream }]);
    servers.push(started.server);
    return started;
  }

  afterEach(async () => {
    await Promise.all(servers.splice(0).map(close));
  });

  it('streams the request body: the upstream receives the first chunk before the client finishes', async () => {
    const firstChunk = deferred();
    const target = await upstream((req, res) => {
      let bytes = 0;
      req.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        firstChunk.resolve();
      });
      req.on('end', () => res.end(`${bytes}`));
    });
    const { port } = await proxy(target);

    const body = await new Promise<string>((resolve, reject) => {
      const request = http.request(
        { host: '127.0.0.1', port, method: 'POST', path: '/file/v1/files', headers: { host: PUBLIC_HOST } },
        (response) => {
          let text = '';
          response.on('data', (chunk) => (text += chunk));
          response.on('end', () => resolve(text));
        },
      );
      request.on('error', reject);
      request.write(Buffer.alloc(64 * 1024));
      within(firstChunk.promise, 2000, 'the first chunk at the upstream')
        .then(async () => {
          const chunk = Buffer.alloc(MiB);
          let sent = 64 * 1024;
          while (sent < 256 * MiB) {
            const size = Math.min(MiB, 256 * MiB - sent);
            if (!request.write(size === MiB ? chunk : chunk.subarray(0, size))) {
              await new Promise((r) => request.once('drain', r));
            }
            sent += size;
          }
          request.end();
        })
        .catch(reject);
    });

    expect(body).toBe(`${256 * MiB}`);
  }, 20000);

  it('streams the response body: the client receives the first chunk before the upstream ends', async () => {
    const clientGotFirst = deferred();
    const target = await upstream((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.write('first,');
      within(clientGotFirst.promise, 2000, 'the first chunk at the client').then(
        () => res.end('last'),
        () => res.end('timeout'),
      );
    });
    const { port } = await proxy(target);

    const body = await new Promise<string>((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/download', headers: { host: PUBLIC_HOST } }, (response) => {
        let text = '';
        response.on('data', (chunk) => {
          text += chunk;
          clientGotFirst.resolve();
        });
        response.on('end', () => resolve(text));
      });
    });

    expect(body).toBe('first,last');
  });

  it('passes server-sent events through without buffering', async () => {
    const clientGotFirst = deferred();
    const target = await upstream((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('data: 1\n\n');
      within(clientGotFirst.promise, 2000, 'the first event at the client').then(
        () => res.end('data: 2\n\n'),
        () => res.end('data: timeout\n\n'),
      );
    });
    const { port } = await proxy(target);

    const events = await new Promise<string>((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/stream', headers: { host: PUBLIC_HOST } }, (response) => {
        let text = '';
        response.on('data', (chunk) => {
          text += chunk;
          clientGotFirst.resolve();
        });
        response.on('end', () => resolve(text));
      });
    });

    expect(events).toBe('data: 1\n\ndata: 2\n\n');
  });

  it('completes an upload sent with Expect: 100-continue', async () => {
    const target = await upstream((req, res) => {
      let bytes = 0;
      req.on('data', (chunk: Buffer) => (bytes += chunk.length));
      req.on('end', () => res.end(`${bytes}`));
    });
    const { port } = await proxy(target);

    const body = await within(
      new Promise<string>((resolve, reject) => {
        const request = http.request(
          {
            host: '127.0.0.1',
            port,
            method: 'POST',
            path: '/file/v1/files',
            headers: { host: PUBLIC_HOST, expect: '100-continue', 'content-length': 2 * MiB },
          },
          (response) => {
            let text = '';
            response.on('data', (chunk) => (text += chunk));
            response.on('end', () => resolve(text));
          },
        );
        request.on('continue', () => request.end(Buffer.alloc(2 * MiB)));
        request.on('error', reject);
      }),
      3000,
      'the upload response',
    );

    expect(body).toBe(`${2 * MiB}`);
  });

  it('aborts the upstream request when the client aborts mid-upload', async () => {
    const firstChunk = deferred();
    const upstreamClosed = deferred<boolean>();
    const target = await upstream((req) => {
      req.on('data', () => firstChunk.resolve());
      req.on('close', () => upstreamClosed.resolve(req.complete));
    });
    const { port } = await proxy(target);

    const request = http.request({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: '/file/v1/files',
      headers: { host: PUBLIC_HOST },
    });
    request.on('error', () => undefined);
    request.write(Buffer.alloc(64 * 1024));
    await within(firstChunk.promise, 2000, 'the first chunk at the upstream');
    request.destroy();

    await expect(within(upstreamClosed.promise, 1000, 'the upstream request to close')).resolves.toBe(false);
  });

  it('closes the client connection when the upstream dies after sending headers', async () => {
    const target = await upstream((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': 1000 });
      res.write('partial');
      setTimeout(() => res.socket.destroy(), 50);
    });
    const { port } = await proxy(target);

    const result = await within(
      new Promise<{ complete: boolean; body: string }>((resolve) => {
        http
          .get({ host: '127.0.0.1', port, path: '/download', headers: { host: PUBLIC_HOST } }, (response) => {
            let text = '';
            response.on('data', (chunk) => (text += chunk));
            response.on('close', () => resolve({ complete: response.complete, body: text }));
          })
          .on('error', () => undefined);
      }),
      2000,
      'the client response to close',
    );

    expect(result.complete).toBe(false);
    expect(result.body).toBe('partial');
  });

  it('proxies a WebSocket upgrade and keeps Host', async () => {
    let upgradeHost: string;
    const target = await upstream((_req, res) => res.end());
    const wss = new WebSocket.Server({ server: target.server });
    wss.on('connection', (socket, request) => {
      upgradeHost = request.headers.host;
      socket.on('message', (message) => socket.send(`echo:${message}`));
    });
    const { port } = await proxy(target);

    const client = new WebSocket(`ws://127.0.0.1:${port}/socket`, { headers: { host: PUBLIC_HOST } });
    const reply = await within(
      new Promise<string>((resolve, reject) => {
        client.on('open', () => client.send('hi'));
        client.on('message', (message) => resolve(`${message}`));
        client.on('error', reject);
      }),
      2000,
      'the WebSocket echo',
    );
    client.close();
    wss.close();

    expect(reply).toBe('echo:hi');
    expect(upgradeHost).toBe(PUBLIC_HOST);
  });

  it('strips the marker from a WebSocket upgrade', async () => {
    let upgradeHeaders: http.IncomingHttpHeaders;
    const target = await upstream((_req, res) => res.end());
    const wss = new WebSocket.Server({ server: target.server });
    wss.on('connection', (socket, request) => {
      upgradeHeaders = request.headers;
      socket.on('message', (message) => socket.send(`echo:${message}`));
    });
    const { port } = await proxy(target);

    const client = new WebSocket(`ws://127.0.0.1:${port}/socket`, {
      headers: { host: PUBLIC_HOST, 'X-ADSP-Authorization-Mode': 'registered' },
    });
    await within(
      new Promise<string>((resolve, reject) => {
        client.on('open', () => client.send('hi'));
        client.on('message', (message) => resolve(`${message}`));
        client.on('error', reject);
      }),
      2000,
      'the WebSocket echo',
    );
    client.close();
    wss.close();

    expect(upgradeHeaders['x-adsp-authorization-mode']).toBeUndefined();
  });

  it('does not authorize WebSocket upgrades', async () => {
    const target = await upstream((_req, res) => res.end());
    const wss = new WebSocket.Server({ server: target.server });
    wss.on('connection', (socket) => socket.on('message', (message) => socket.send(`echo:${message}`)));
    const authorize = jest.fn();
    const started = await startProxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }], { authorize });
    servers.push(started.server);

    const client = new WebSocket(`ws://127.0.0.1:${started.port}/socket`, { headers: { host: PUBLIC_HOST } });
    const reply = await within(
      new Promise<string>((resolve, reject) => {
        client.on('open', () => client.send('hi'));
        client.on('message', (message) => resolve(`${message}`));
        client.on('error', reject);
      }),
      2000,
      'the WebSocket echo',
    );
    client.close();
    wss.close();

    expect(reply).toBe('echo:hi');
    expect(authorize).not.toHaveBeenCalled();
  });

  it('proxies socket.io with long-polling, then upgrades to WebSocket', async () => {
    const target = await upstream((_req, res) => res.end());
    const ioServer = new SocketIoServer(target.server);
    ioServer.on('connection', (socket) =>
      socket.on('ping-test', (callback: (value: string) => void) => callback('pong')),
    );
    const { port } = await proxy(target, ['127.0.0.1']);

    const client = socketIoClient(`http://127.0.0.1:${port}`, { reconnection: false });
    const reply = await within(
      new Promise<string>((resolve, reject) => {
        client.on('connect_error', reject);
        client.emit('ping-test', resolve);
      }),
      3000,
      'the socket.io reply',
    );
    const transport = await within(
      new Promise<string>((resolve) => {
        if (client.io.engine.transport.name === 'websocket') {
          resolve('websocket');
        } else {
          client.io.engine.once('upgrade', (upgraded: { name: string }) => resolve(upgraded.name));
        }
      }),
      3000,
      'the socket.io upgrade',
    );
    client.close();
    ioServer.close();

    expect(reply).toBe('pong');
    expect(transport).toBe('websocket');
  });

  it('answers 408 when the client does not finish its request in time, and releases the upstream', async () => {
    const upstreamClosed = deferred<boolean>();
    const target = await upstream((req) => req.on('close', () => upstreamClosed.resolve(req.complete)));
    const started = await startProxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }], { requestTimeoutMs: 300 });
    servers.push(started.server);

    const received = await within(
      new Promise<string>((resolve) => {
        const socket = net.connect(started.port, '127.0.0.1', () =>
          socket.write(`POST /file/v1/files HTTP/1.1\r\nHost: ${PUBLIC_HOST}\r\nContent-Length: 100\r\n\r\nabc`),
        );
        let data = '';
        socket.on('data', (chunk) => (data += chunk));
        socket.on('close', () => resolve(data));
        socket.on('error', () => undefined);
      }),
      3000,
      'the proxy to end the stalled request',
    );

    expect(received.startsWith('HTTP/1.1 408')).toBe(true);
    await expect(within(upstreamClosed.promise, 1000, 'the upstream request to close')).resolves.toBe(false);
  });

  it('logs the target when an upgrade cannot reach the upstream', async () => {
    const closed = http.createServer();
    const closedPort = await listen(closed);
    await close(closed);
    const started = await startProxy([{ hosts: [PUBLIC_HOST], upstream: `http://file-service-direct:${closedPort}` }]);
    servers.push(started.server);

    await within(
      new Promise<void>((resolve) => {
        const client = new WebSocket(`ws://127.0.0.1:${started.port}/socket`, { headers: { host: PUBLIC_HOST } });
        client.on('error', () => resolve());
        client.on('close', () => resolve());
      }),
      2000,
      'the upgrade to fail',
    );

    expect(started.logger.warn).toHaveBeenCalledWith(
      'Upstream request failed.',
      expect.objectContaining({ target: `file-service-direct:${closedPort}`, path: '/socket', code: 'ECONNREFUSED' }),
    );
  });

  it('refuses an upgrade for an unknown host with 421', async () => {
    const target = await upstream((_req, res) => res.end());
    const { port } = await proxy(target);

    const status = await within(
      new Promise<number>((resolve) => {
        const client = new WebSocket(`ws://127.0.0.1:${port}/socket`, { headers: { host: 'other.example' } });
        client.on('unexpected-response', (_request, response) => resolve(response.statusCode));
        client.on('error', () => undefined);
      }),
      2000,
      'the upgrade refusal',
    );

    expect(status).toBe(421);
  });
  it('releases the upstream response when the client disconnects mid-download', async () => {
    const upstreamClosed = deferred();
    let timer: NodeJS.Timeout;
    const target = await upstream((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      timer = setInterval(() => res.write(Buffer.alloc(1024)), 20);
      res.on('close', () => {
        clearInterval(timer);
        upstreamClosed.resolve();
      });
    });
    const { port } = await proxy(target);

    http.get({ host: '127.0.0.1', port, path: '/download', headers: { host: PUBLIC_HOST } }, (response) => {
      response.once('data', () => response.destroy());
    });

    await expect(within(upstreamClosed.promise, 1000, 'the upstream response to close')).resolves.toBeUndefined();
    clearInterval(timer);
  });

  it('logs a response that the upstream ends early as a warning and as incomplete', async () => {
    const target = await upstream((_req, res) => {
      res.writeHead(200, { 'content-length': 1000 });
      res.write('partial');
      setTimeout(() => res.socket.destroy(), 50);
    });
    const started = await proxy(target);

    await new Promise<void>((resolve) => {
      http
        .get(
          { host: '127.0.0.1', port: started.port, path: '/download', headers: { host: PUBLIC_HOST } },
          (response) => {
            response.resume();
            response.on('close', () => resolve());
          },
        )
        .on('error', () => resolve());
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(started.logger.warn).toHaveBeenCalledWith(
      'Upstream response ended early.',
      expect.objectContaining({ path: '/download', status: 200 }),
    );
    expect(started.logger.info).toHaveBeenCalledWith(
      'Proxied request.',
      expect.objectContaining({ path: '/download', complete: false }),
    );
  });

  async function upgradeThenReset(port: number, host: string, waitFor?: Promise<void>): Promise<void> {
    const socket = net.connect(port, '127.0.0.1');
    socket.on('error', () => undefined);
    await new Promise((resolve) => socket.once('connect', resolve));
    socket.write(
      `GET /socket HTTP/1.1\r\nHost: ${host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
        'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n',
    );
    if (waitFor) {
      await waitFor;
    }
    socket.resetAndDestroy();
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  it('survives a client that resets the connection while an upgrade waits for the upstream, and releases the upstream', async () => {
    const upgradeArrived = deferred<net.Socket>();
    const target = await upstream((_req, res) => res.end());
    target.server.on('upgrade', (_req, socket: net.Socket) => {
      socket.on('error', () => undefined);
      socket.resume();
      upgradeArrived.resolve(socket);
    });
    const { port } = await proxy(target);
    const upstreamSocket = within(upgradeArrived.promise, 2000, 'the upgrade at the upstream');

    try {
      await upgradeThenReset(
        port,
        PUBLIC_HOST,
        upstreamSocket.then(() => undefined),
      );
      const socket = await upstreamSocket;
      // Upgraded sockets are half-open, so the upstream sees the proxy leave as 'end', not 'close'.
      const released = await within(
        new Promise<boolean>((resolve) => {
          if (socket.readableEnded || socket.destroyed) {
            resolve(true);
          }
          socket.once('end', () => resolve(true));
          socket.once('close', () => resolve(true));
        }),
        1000,
        'the upstream socket to end',
      ).catch(() => false);

      expect(released).toBe(true);
      expect((await send(port, { path: '/health', headers: { host: 'probe' } })).status).toBe(200);
    } finally {
      (await upstreamSocket.catch(() => undefined))?.destroy();
    }
  });

  it('survives clients that reset the connection during a refused upgrade', async () => {
    const target = await upstream((_req, res) => res.end());
    const { port } = await proxy(target);

    for (let i = 0; i < 20; i++) {
      await upgradeThenReset(port, 'other.example');
    }

    expect((await send(port, { path: '/health', headers: { host: 'probe' } })).status).toBe(200);
  });
});
