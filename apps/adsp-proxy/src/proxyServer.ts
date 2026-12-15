import * as http from 'http';
import * as httpProxy from 'http-proxy';
import type { Socket } from 'net';
import type { Logger } from 'winston';
import { stripAuthorizationMarker } from './authorization/marker';
import { forwardedHeaders } from './forwardedHeaders';
import { removeHopByHopHeaders } from './hopByHop';
import type { HostTable, ProxyTarget } from './hostTable';

export interface ProxyServerOptions {
  hostTable: HostTable;
  logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  isReady: () => boolean;
  agent: http.Agent;
  requestTimeoutMs: number;
}

interface RequestContext {
  target: ProxyTarget;
  start: number;
  bytes: number;
  timedOut: boolean;
  clientConnection: string | undefined;
}

function pathOf(url: string | undefined): string {
  const path = url || '/';
  const query = path.indexOf('?');
  return query === -1 ? path : path.substring(0, query);
}

function replyText(res: http.ServerResponse, status: number, text: string) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

export function createProxyServer({
  hostTable,
  logger,
  isReady,
  agent,
  requestTimeoutMs,
}: ProxyServerOptions): http.Server {
  const contexts = new WeakMap<http.IncomingMessage, RequestContext>();
  const proxy = httpProxy.createProxyServer({ xfwd: false, changeOrigin: false, ws: true });
  // http-proxy's deleteLength pass sets content-length 0 on a chunked DELETE or OPTIONS but still sends the body,
  // so the upstream would read the body as a second request.
  const passes = proxy as unknown as { webPasses: { name: string }[] };
  passes.webPasses = passes.webPasses.filter((pass) => pass.name !== 'deleteLength');

  proxy.on('proxyReq', (proxyReq, req) => {
    // http-proxy aborts on its own proxyTimeout; this flag is how the error handler tells a timeout (504) from a failure (502).
    proxyReq.on('timeout', () => {
      const context = contexts.get(req);
      if (context) {
        context.timedOut = true;
      }
    });
  });

  proxy.on('proxyReqWs', (proxyReq, _req, socket) => {
    // A client that leaves before the upstream answers the upgrade must not keep the upstream request open.
    socket.on('close', () => proxyReq.destroy());
  });

  proxy.on('proxyRes', (proxyRes, req, res) => {
    const context = contexts.get(req);
    // The upstream's connection headers describe the proxy-to-service connection; answer what the client asked for.
    delete proxyRes.headers['keep-alive'];
    proxyRes.headers.connection = /\bclose\b/i.test(context?.clientConnection || '') ? 'close' : 'keep-alive';

    let clientGone = false;
    res.on('close', () => {
      if (!res.writableFinished) {
        clientGone = true;
        proxyRes.destroy();
      }
    });
    proxyRes.on('data', (chunk: Buffer) => {
      if (context) {
        context.bytes += chunk.length;
      }
    });
    proxyRes.on('close', () => {
      if (!proxyRes.complete && !clientGone) {
        logger.warn('Upstream response ended early.', {
          target: context?.target.upstream.host,
          method: req.method,
          path: pathOf(req.url),
          status: proxyRes.statusCode,
        });
        res.destroy();
      }
    });
  });

  proxy.on('error', (err: NodeJS.ErrnoException, req, resOrSocket) => {
    const context = contexts.get(req);
    logger.warn('Upstream request failed.', {
      target: context?.target.upstream.host,
      method: req.method,
      path: pathOf(req.url),
      code: err.code,
    });

    if (!(resOrSocket instanceof http.ServerResponse)) {
      (resOrSocket as Socket).destroy();
    } else if (resOrSocket.headersSent) {
      resOrSocket.destroy();
    } else if (context?.timedOut) {
      replyText(resOrSocket, 504, 'Gateway timeout');
    } else {
      replyText(resOrSocket, 502, 'Bad gateway');
    }
  });

  // A deadline for receiving the whole request, so a stalled client cannot hold a connection open. It is set just above
  // the 300 s default of the Node services, so for them the service stays the tighter limit.
  const timeouts = { requestTimeout: requestTimeoutMs, connectionsCheckingInterval: Math.min(30000, requestTimeoutMs) };
  const server = http.createServer(timeouts, (req, res) => {
    const target = hostTable.resolve(req.headers.host);
    if (!target) {
      if (req.method === 'GET' && pathOf(req.url) === '/live') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
      } else if (req.method === 'GET' && pathOf(req.url) === '/health') {
        const ready = isReady();
        res.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: ready ? 'ok' : 'not ready' }));
      } else {
        logger.warn('Rejected request for a host that is not in the host table.', {
          host: req.headers.host,
          method: req.method,
          path: pathOf(req.url),
        });
        replyText(res, 421, 'Misdirected request');
      }
      return;
    }

    const context: RequestContext = {
      target,
      start: Date.now(),
      bytes: 0,
      timedOut: false,
      clientConnection: req.headers.connection,
    };
    contexts.set(req, context);
    res.on('close', () => {
      logger.info('Proxied request.', {
        target: target.upstream.host,
        method: req.method,
        path: pathOf(req.url),
        status: res.headersSent ? res.statusCode : undefined,
        complete: res.writableFinished,
        durationMs: Date.now() - context.start,
        bytes: context.bytes,
      });
    });

    removeHopByHopHeaders(req.headers);
    stripAuthorizationMarker(req.headers);
    proxy.web(req, res, {
      target: target.upstream.origin,
      agent,
      proxyTimeout: target.timeoutMs,
      headers: forwardedHeaders(req.headers, req.socket.remoteAddress, req.socket.localPort),
    });
  });

  server.on('upgrade', (req: http.IncomingMessage, socket: Socket, head: Buffer) => {
    // Node removes its own socket error listener on upgrade, and http-proxy adds one only after the upstream answers.
    socket.on('error', (err: NodeJS.ErrnoException) => {
      logger.warn('Client connection failed during an upgrade.', { path: pathOf(req.url), code: err.code });
      socket.destroy();
    });
    const target = hostTable.resolve(req.headers.host);
    if (!target) {
      logger.warn('Rejected upgrade for a host that is not in the host table.', {
        host: req.headers.host,
        path: pathOf(req.url),
      });
      socket.end('HTTP/1.1 421 Misdirected Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }

    contexts.set(req, {
      target,
      start: Date.now(),
      bytes: 0,
      timedOut: false,
      clientConnection: req.headers.connection,
    });
    stripAuthorizationMarker(req.headers);
    proxy.ws(req, socket, head, {
      target: target.upstream.origin,
      agent,
      headers: forwardedHeaders(req.headers, req.socket.remoteAddress, req.socket.localPort),
    });
  });

  return server;
}
