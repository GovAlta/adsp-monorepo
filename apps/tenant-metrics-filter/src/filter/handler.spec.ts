import * as express from 'express';
import { createServer, IncomingHttpHeaders, request as httpRequest, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';
import * as request from 'supertest';
import { Logger } from 'winston';
import { createFilterHandler, routeOf, TOKEN_HEADER } from './handler';
import { InvalidQueryError, PromqlNode } from './promql';

const listen = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)),
  );

// Stands in for Prometheus's parser: a query starting with a metric name selects that metric, one starting with { has
// no metric name, and 'bad{' doesn't parse.
async function fakeParse(query: string): Promise<PromqlNode> {
  if (query === 'bad{') {
    throw new InvalidQueryError('parse error: unexpected end of input inside braces');
  }
  const name = /^[a-z_:]+/.exec(query)?.[0];
  return {
    type: 'vectorSelector',
    matchers: name ? [{ name: '__name__', type: '=', value: name }] : [{ name: 'job', type: '=', value: 'x' }],
  };
}

describe('filter handler', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const approved = new Set(['adsp_form_submissions_total', 'adsp_file_uploads_total']);
  const readGrants = jest.fn();
  let upstream: Server;
  let upstreamUrl: string;
  let received: { method: string; url: string; headers: IncomingHttpHeaders; body: string }[];

  beforeAll(async () => {
    // Stands in for prom-label-proxy.
    upstream = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        received.push({ method: req.method, url: req.url, headers: req.headers, body });
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ status: 'success', data: [] }));
      });
    });
    upstreamUrl = `http://127.0.0.1:${await listen(upstream)}`;
  });

  afterAll(() => new Promise<void>((resolve) => upstream.close(() => resolve())));

  beforeEach(() => {
    received = [];
    readGrants.mockReset().mockResolvedValue(['a1', 'c3']);
  });

  function createApp(props: { token?: string; upstream?: string; upstreamTimeoutMs?: number } = {}) {
    const app = express();
    app.use(
      createFilterHandler({
        logger: loggerMock,
        readGrants,
        parse: fakeParse,
        approved,
        upstreamUrl: props.upstream ?? upstreamUrl,
        token: props.token,
        upstreamTimeoutMs: props.upstreamTimeoutMs,
      }),
    );
    return app;
  }

  const fromGrafana = { 'X-Grafana-User': 'core:abc' };

  // Sends the request target exactly as given, which supertest would normalize first.
  async function sendRaw(path: string): Promise<number> {
    const server = createServer(createApp());
    const port = await listen(server);
    try {
      return await new Promise<number>((resolve, reject) => {
        const req = httpRequest({ host: '127.0.0.1', port, path, headers: fromGrafana }, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', reject);
        req.end();
      });
    } finally {
      server.close();
    }
  }

  // Stands in for a prom-label-proxy that answers with onRequest, and reports when the filter's connection closes.
  async function startUpstream(onRequest: (res: ServerResponse) => void) {
    let connectionClosed: () => void;
    const closed = new Promise<void>((resolve) => (connectionClosed = resolve));
    const server = createServer((_req, res) => onRequest(res));
    server.on('connection', (socket) => socket.on('close', () => connectionClosed()));
    const url = `http://127.0.0.1:${await listen(server)}`;
    const stop = () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    };
    return { url, closed, stop };
  }

  it('sends a query for an approved metric on, limited to the granted tenants', async () => {
    await request(createApp())
      .post('/api/v1/query_range')
      .set({ ...fromGrafana, 'X-Adsp-Tenant': 'forged', Authorization: 'Bearer forged', Cookie: 'grafana_session=x' })
      .type('form')
      .send({ query: 'adsp_form_submissions_total{adsp_tenant_id=~"a1|c3"}', start: '1', end: '2', step: '60' })
      .expect(200);

    expect(readGrants).toHaveBeenCalledWith('core:abc');
    expect(received).toHaveLength(1);
    const [{ url, headers, body }] = received;
    expect(url).toBe('/api/v1/query_range');
    // Node joins repeated headers; prom-label-proxy reads each value.
    expect(headers['x-adsp-tenant']).toBe('a1, c3');
    expect(headers).not.toHaveProperty('authorization');
    expect(headers).not.toHaveProperty('cookie');
    expect(Object.fromEntries(new URLSearchParams(body))).toEqual({
      query: 'adsp_form_submissions_total{adsp_tenant_id=~"a1|c3"}',
      start: '1',
      end: '2',
      step: '60',
    });
  });

  it('refuses a request without a Grafana user', async () => {
    await request(createApp()).get('/api/v1/query?query=adsp_form_submissions_total').expect(403);

    expect(readGrants).not.toHaveBeenCalled();
    expect(received).toHaveLength(0);
  });

  it('refuses a user without an active grant', async () => {
    readGrants.mockResolvedValueOnce([]);

    const res = await request(createApp())
      .get('/api/v1/query?query=adsp_form_submissions_total')
      .set(fromGrafana)
      .expect(403);

    expect(res.body).toEqual({ status: 'error', errorType: 'forbidden', error: 'No tenant access.' });
    expect(received).toHaveLength(0);
  });

  it('answers 503 when grants cannot be read, without passing the request on', async () => {
    readGrants.mockRejectedValueOnce(new Error('connection lost'));

    await request(createApp()).get('/api/v1/query?query=adsp_form_submissions_total').set(fromGrafana).expect(503);

    expect(received).toHaveLength(0);
  });

  it.each([
    ['a metric that is not approved', 'http_server_request_count_total', 403],
    ['a selector without a metric name', '{job="x"}', 403],
    ['a query that does not parse', 'bad{', 400],
  ])('refuses %s', async (_case, query, status) => {
    await request(createApp())
      .get(`/api/v1/query?query=${encodeURIComponent(query)}`)
      .set(fromGrafana)
      .expect(status);

    expect(received).toHaveLength(0);
  });

  it('refuses more or less than one query', async () => {
    await request(createApp()).get('/api/v1/query').set(fromGrafana).expect(400);
    await request(createApp())
      .get('/api/v1/query?query=adsp_form_submissions_total&query=adsp_file_uploads_total')
      .set(fromGrafana)
      .expect(400);

    expect(received).toHaveLength(0);
  });

  it('checks series selectors, and requires one', async () => {
    await request(createApp())
      .get(`/api/v1/series?match[]=${encodeURIComponent('adsp_file_uploads_total')}`)
      .set(fromGrafana)
      .expect(200);
    await request(createApp())
      .get(`/api/v1/series?match[]=${encodeURIComponent('http_server_request_count_total')}`)
      .set(fromGrafana)
      .expect(403);
    await request(createApp()).get('/api/v1/series').set(fromGrafana).expect(400);

    expect(received.map(({ url }) => url)).toEqual(['/api/v1/series?match%5B%5D=adsp_file_uploads_total']);
  });

  it('limits label names and values without a selector to the approved metrics', async () => {
    await request(createApp()).get('/api/v1/label/__name__/values').set(fromGrafana).expect(200);
    await request(createApp()).post('/api/v1/labels').set(fromGrafana).type('form').send({ start: '1' }).expect(200);

    const approvedOnly = '{__name__=~"adsp_file_uploads_total|adsp_form_submissions_total"}';
    expect(new URL(received[0].url, 'http://x').searchParams.getAll('match[]')).toEqual([approvedOnly]);
    expect(new URLSearchParams(received[1].body).getAll('match[]')).toEqual([approvedOnly]);
    expect(received[1].headers['content-length']).toBe(`${Buffer.byteLength(received[1].body)}`);
  });

  it('checks the selectors of label requests that give them', async () => {
    await request(createApp())
      .get(`/api/v1/label/adsp_tenant_id/values?match[]=${encodeURIComponent('http_server_request_count_total')}`)
      .set(fromGrafana)
      .expect(403);

    expect(received).toHaveLength(0);
  });

  it.each([
    ['GET', '/api/v1/metadata'],
    ['GET', '/api/v1/query_exemplars?query=adsp_form_submissions_total'],
    ['GET', '/api/v1/rules'],
    ['GET', '/api/v1/targets'],
    ['DELETE', '/api/v1/query'],
  ])('refuses %s %s', async (method, path) => {
    await request(createApp())[method.toLowerCase()](path).set(fromGrafana).expect(403);

    expect(received).toHaveLength(0);
  });

  it('passes build info on for the data source health check', async () => {
    await request(createApp()).get('/api/v1/status/buildinfo').set(fromGrafana).expect(200);

    expect(received.map(({ url }) => url)).toEqual(['/api/v1/status/buildinfo']);
  });

  it('requires the shared token when one is set, and does not pass it on', async () => {
    const app = createApp({ token: 'grafana-token' });

    await request(app).get('/api/v1/status/buildinfo').set(fromGrafana).expect(403);
    await request(app)
      .get('/api/v1/status/buildinfo')
      .set({ ...fromGrafana, [TOKEN_HEADER]: 'other-token' })
      .expect(403);
    await request(app)
      .get('/api/v1/status/buildinfo')
      .set({ ...fromGrafana, [TOKEN_HEADER]: 'grafana-token' })
      .expect(200);

    expect(received).toHaveLength(1);
    expect(received[0].headers).not.toHaveProperty(TOKEN_HEADER);
  });

  it('answers 502 when prom-label-proxy is down', async () => {
    await request(createApp({ upstream: 'http://127.0.0.1:1' }))
      .get('/api/v1/query?query=adsp_form_submissions_total')
      .set(fromGrafana)
      .expect(502);
  });

  it.each([
    ['names another host', '//example.invalid/api/v1/query?query=adsp_form_submissions_total'],
    ['names another host with a backslash', '/\\example.invalid/api/v1/query?query=adsp_form_submissions_total'],
    ['is an absolute URL', 'http://example.invalid/api/v1/query?query=adsp_form_submissions_total'],
    ["doesn't parse", '//['],
    ["doesn't parse after a backslash", '/\\['],
  ])('answers 400, without passing it on, when the request URL %s', async (_case, path) => {
    expect(await sendRaw(path)).toBe(400);

    expect(received).toHaveLength(0);
  });

  it('refuses a GET request with a body, which Prometheus would not read', async () => {
    await request(createApp())
      .get('/api/v1/label/__name__/values')
      .set(fromGrafana)
      .type('form')
      .send('start=1')
      .expect(400);

    expect(received).toHaveLength(0);
  });

  it('checks a form body whatever the case of its content type, and sends the standard one on', async () => {
    const formUpperCase = { ...fromGrafana, 'Content-Type': 'APPLICATION/X-WWW-FORM-URLENCODED' };

    await request(createApp())
      .post('/api/v1/query')
      .set(formUpperCase)
      .send('query=http_server_request_count_total')
      .expect(403);
    await request(createApp())
      .post('/api/v1/query')
      .set(formUpperCase)
      .send('query=adsp_form_submissions_total')
      .expect(200);

    expect(received).toHaveLength(1);
    expect(received[0].headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(received[0].body).toBe('query=adsp_form_submissions_total');
  });

  it.each([
    ['text/plain', 'query=http_server_request_count_total'],
    ['application/json', '{"query":"http_server_request_count_total"}'],
  ])('refuses a POST body of type %s with 415', async (type, body) => {
    await request(createApp())
      .post('/api/v1/query?query=adsp_form_submissions_total')
      .set({ ...fromGrafana, 'Content-Type': type })
      .send(body)
      .expect(415);

    expect(received).toHaveLength(0);
  });

  it('answers 504 when prom-label-proxy takes too long, and drops the connection to it', async () => {
    const slow = await startUpstream(() => undefined);
    try {
      await request(createApp({ upstream: slow.url, upstreamTimeoutMs: 50 }))
        .get('/api/v1/query?query=adsp_form_submissions_total')
        .set(fromGrafana)
        .expect(504);
      await slow.closed;
    } finally {
      await slow.stop();
    }
  });

  it('stops waiting on prom-label-proxy when the caller goes away', async () => {
    const slow = await startUpstream(() => undefined);
    try {
      await expect(
        request(createApp({ upstream: slow.url }))
          .get('/api/v1/query?query=adsp_form_submissions_total')
          .set(fromGrafana)
          .timeout(200),
      ).rejects.toThrow();
      await slow.closed;
    } finally {
      await slow.stop();
    }
  });

  it('cuts the response off when prom-label-proxy stops partway', async () => {
    const cut = await startUpstream((res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"status":');
      setTimeout(() => res.destroy(), 10);
    });
    try {
      await expect(
        request(createApp({ upstream: cut.url }))
          .get('/api/v1/query?query=adsp_form_submissions_total')
          .set(fromGrafana),
      ).rejects.toThrow();
    } finally {
      await cut.stop();
    }
  });

  it('answers 500 when something unexpected fails, rather than stopping', async () => {
    readGrants.mockResolvedValueOnce(undefined);

    const res = await request(createApp())
      .get('/api/v1/query?query=adsp_form_submissions_total')
      .set(fromGrafana)
      .expect(500);

    expect(res.body).toEqual({ status: 'error', errorType: 'internal', error: 'The request could not be handled.' });
    expect(received).toHaveLength(0);
  });

  it('refuses label values for a name that is not a Prometheus label name', async () => {
    await request(createApp()).get('/api/v1/label/a%2Fb/values').set(fromGrafana).expect(403);
    await request(createApp()).get('/api/v1/label/a.b/values').set(fromGrafana).expect(403);

    expect(received).toHaveLength(0);
  });

  it('knows the endpoints tenant Grafana uses, and the path to send on', () => {
    expect(
      ['/api/v1/query', '/api/v1/query_range', '/api/v1/series', '/api/v1/labels', '/api/v1/label/job/values'].map(
        routeOf,
      ),
    ).toEqual([
      { endpoint: 'query', path: '/api/v1/query' },
      { endpoint: 'query', path: '/api/v1/query_range' },
      { endpoint: 'series', path: '/api/v1/series' },
      { endpoint: 'labels', path: '/api/v1/labels' },
      { endpoint: 'labels', path: '/api/v1/label/job/values' },
    ]);
    expect(routeOf('/api/v1/label/job/values/extra')).toBeUndefined();
    expect(routeOf('/api/v1/metadata')).toBeUndefined();
  });
});
