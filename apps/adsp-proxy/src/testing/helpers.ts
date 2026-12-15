import * as http from 'http';
import type { AddressInfo, LookupFunction } from 'net';
import type { Authorize } from '../authorization/authorizer';
import type { HostTableEntry } from '../hostTable';
import { HostTable } from '../hostTable';
import { environment } from '../environments/environment';
import { createProxyServer } from '../proxyServer';
import { createUpstreamAgent } from '../upstreamAgent';

// Resolves every name, including '<name>-direct', to the loopback address so tests can use real host tables.
const loopbackLookup: LookupFunction = (_hostname, options, callback) => {
  if (options?.all) {
    (callback as unknown as (err: null, addresses: { address: string; family: number }[]) => void)(null, [
      { address: '127.0.0.1', family: 4 },
    ]);
  } else {
    callback(null, '127.0.0.1', 4);
  }
};

export function loopbackAgent(idleTimeoutMs = environment.UPSTREAM_IDLE_TIMEOUT_MS): http.Agent {
  return createUpstreamAgent({ idleTimeoutMs, lookup: loopbackLookup });
}

export async function listen(server: http.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

export async function close(server: http.Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

export interface Upstream {
  server: http.Server;
  port: number;
  upstream: string;
}

export async function startUpstream(handler: http.RequestListener, name = 'file-service-direct'): Promise<Upstream> {
  const server = http.createServer(handler);
  const port = await listen(server);
  return { server, port, upstream: `http://${name}:${port}` };
}

export interface FakeLogger {
  info: jest.Mock;
  warn: jest.Mock;
  error: jest.Mock;
}

export interface Proxy {
  server: http.Server;
  port: number;
  logger: FakeLogger;
  setReady: (ready: boolean) => void;
}

export async function startProxy(
  entries: HostTableEntry[],
  {
    requestTimeoutMs = 310000,
    upstreamIdleTimeoutMs = undefined as number | undefined,
    authorize = undefined as Authorize | undefined,
  } = {},
): Promise<Proxy> {
  let ready = true;
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const server = createProxyServer({
    hostTable: HostTable.parse(JSON.stringify(entries)),
    logger,
    isReady: () => ready,
    agent: loopbackAgent(upstreamIdleTimeoutMs),
    requestTimeoutMs,
    authorize,
  });
  const port = await listen(server);
  return { server, port, logger, setReady: (value) => (ready = value) };
}

export interface Response {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export function send(port: number, options: http.RequestOptions & { body?: string | Buffer }): Promise<Response> {
  return new Promise((resolve, reject) => {
    const { body, ...requestOptions } = options;
    const request = http.request({ host: '127.0.0.1', port, ...requestOptions }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }),
      );
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end(body);
  });
}

export function readBody(request: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}
