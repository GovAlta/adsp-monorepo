import * as http from 'http';
import type { Socket } from 'net';
import { close, Proxy, send, startProxy, startUpstream, Upstream } from './testing/helpers';
import { environment } from './environments/environment';

const PUBLIC_HOST = 'file-service.adsp-dev.gov.ab.ca';

describe('upstream connections', () => {
  const servers: http.Server[] = [];
  let connections: Socket[];

  async function upstream({ keepAliveTimeoutMs = 5000, delayMs = 0 } = {}): Promise<Upstream> {
    const started = await startUpstream((_req, res) => setTimeout(() => res.end('ok'), delayMs));
    started.server.keepAliveTimeout = keepAliveTimeoutMs;
    started.server.on('connection', (socket: Socket) => connections.push(socket));
    servers.push(started.server);
    return started;
  }

  async function proxy(
    target: Upstream,
    { upstreamIdleTimeoutMs = undefined as number | undefined } = {},
  ): Promise<Proxy> {
    const started = await startProxy([{ hosts: [PUBLIC_HOST], upstream: target.upstream }], { upstreamIdleTimeoutMs });
    servers.push(started.server);
    return started;
  }

  beforeEach(() => {
    connections = [];
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map(close));
  });

  it('reuses one upstream connection for consecutive requests', async () => {
    const target = await upstream();
    const { port } = await proxy(target);

    for (let i = 0; i < 3; i++) {
      const res = await send(port, { path: '/', headers: { host: PUBLIC_HOST } });
      expect(res.status).toBe(200);
    }

    expect(connections.length).toBe(1);
  });

  it('closes an idle upstream connection before the upstream closes it', async () => {
    const target = await upstream({ keepAliveTimeoutMs: 1000 });
    const { port } = await proxy(target, { upstreamIdleTimeoutMs: 200 });

    await send(port, { path: '/', headers: { host: PUBLIC_HOST } });
    let closedByProxy = false;
    connections[0].on('end', () => (closedByProxy = true));
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(closedByProxy).toBe(true);
  });

  it('opens a new upstream connection for a request after it closed an idle one', async () => {
    const target = await upstream({ keepAliveTimeoutMs: 1000 });
    const { port } = await proxy(target, { upstreamIdleTimeoutMs: 200 });

    await send(port, { path: '/', headers: { host: PUBLIC_HOST } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    const res = await send(port, { path: '/', headers: { host: PUBLIC_HOST } });

    expect(res.status).toBe(200);
    expect(connections.length).toBe(2);
  });

  it('completes a response that takes longer than the idle timeout', async () => {
    const target = await upstream({ delayMs: 500 });
    const { port } = await proxy(target, { upstreamIdleTimeoutMs: 200 });

    const res = await send(port, { path: '/', headers: { host: PUBLIC_HOST } });

    expect(res.status).toBe(200);
    expect(res.body).toBe('ok');
  });

  it('closes idle connections sooner than a Node service does, by default', () => {
    expect(environment.UPSTREAM_IDLE_TIMEOUT_MS).toBeLessThan(new http.Server().keepAliveTimeout);
  });
});
