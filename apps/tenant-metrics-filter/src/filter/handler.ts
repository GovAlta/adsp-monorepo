import { timingSafeEqual } from 'crypto';
import { Request, RequestHandler, Response } from 'express';
import { IncomingHttpHeaders, request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';
import { Logger } from 'winston';
import { GrantReader } from './grants';
import { approvedSelector, checkApprovedMetrics, InvalidQueryError, QueryParser } from './promql';

const LOG_CONTEXT = { context: 'TenantMetricsFilter' };
export const TOKEN_HEADER = 'x-tenant-metrics-token';
const MAX_BODY_BYTES = 1024 * 1024;

// The Prometheus API endpoints tenant Grafana needs. Others (metadata, exemplars, rules, alerts, ...) aren't available.
type Endpoint = 'buildinfo' | 'query' | 'series' | 'labels';
const ENDPOINTS: ReadonlyArray<readonly [string, Endpoint]> = [
  ['/api/v1/status/buildinfo', 'buildinfo'],
  ['/api/v1/query', 'query'],
  ['/api/v1/query_range', 'query'],
  ['/api/v1/series', 'series'],
  ['/api/v1/labels', 'labels'],
];
// A Prometheus label name, as in /api/v1/label/<name>/values.
const LABEL_VALUES_PATH = /^\/api\/v1\/label\/([a-zA-Z_][a-zA-Z0-9_]*)\/values$/;

interface Route {
  endpoint: Endpoint;
  // The path sent to prom-label-proxy: made from the known paths and a valid label name, not taken from the request.
  path: string;
}

export function routeOf(path: string): Route | undefined {
  const known = ENDPOINTS.find(([knownPath]) => knownPath === path);
  if (known) {
    return { endpoint: known[1], path: known[0] };
  }
  const labelValues = LABEL_VALUES_PATH.exec(path);
  return labelValues ? { endpoint: 'labels', path: `/api/v1/label/${labelValues[1]}/values` } : undefined;
}

class RefusedQueryError extends Error {}
class BodyTooLargeError extends Error {}

function sendError(res: Response, status: number, errorType: string, message: string) {
  res.status(status).json({ status: 'error', errorType, error: message });
}

function sameToken(value: unknown, token: string): boolean {
  const given = Buffer.from(typeof value === 'string' ? value : '');
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function readBody(req: Request): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new BodyTooLargeError();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Tenant scoping and credentials from the caller never reach prom-label-proxy.
const DROPPED_HEADERS = [
  'host',
  'content-length',
  'transfer-encoding',
  'x-adsp-tenant',
  'authorization',
  'cookie',
  TOKEN_HEADER,
];

function upstreamHeaders(headers: IncomingHttpHeaders, tenants: string[], body: Buffer): IncomingHttpHeaders {
  const result: IncomingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!DROPPED_HEADERS.includes(name)) {
      result[name] = value;
    }
  }
  result['x-adsp-tenant'] = tenants;
  if (body.length > 0) {
    result['content-length'] = `${body.length}`;
  }
  return result;
}

interface FilterHandlerProps {
  logger: Logger;
  readGrants: GrantReader;
  parse: QueryParser;
  approved: Set<string>;
  // prom-label-proxy, which enforces adsp_tenant_id from the X-Adsp-Tenant headers.
  upstreamUrl: string;
  // When set, requests must carry it in X-Tenant-Metrics-Token.
  token?: string;
}

/**
 * Tenant Grafana's data source. Lets through only Prometheus requests from a Grafana user (X-Grafana-User) with an
 * active grant, for approved metrics, and sends them to prom-label-proxy with one X-Adsp-Tenant header per granted
 * tenant, so every query, series and label lookup is limited to those tenants.
 */
export function createFilterHandler({
  logger,
  readGrants,
  parse,
  approved,
  upstreamUrl,
  token,
}: FilterHandlerProps): RequestHandler {
  // Requests go only to prom-label-proxy's configured address; a request adds just a known path and its query.
  const upstreamBase = new URL(upstreamUrl);
  const sendUpstream = upstreamBase.protocol === 'https:' ? httpsRequest : httpRequest;

  async function checkQuery(query: string) {
    const reason = checkApprovedMetrics(await parse(query), approved);
    if (reason) {
      throw new RefusedQueryError(reason);
    }
  }

  return async (req, res) => {
    const url = new URL(req.originalUrl, 'http://filter');
    const route = routeOf(url.pathname);
    const endpoint = route?.endpoint;
    if (token && !sameToken(req.headers[TOKEN_HEADER], token)) {
      logger.warn(`Refused ${url.pathname}: missing or wrong token.`, LOG_CONTEXT);
      sendError(res, 403, 'forbidden', 'Not allowed.');
      return;
    }
    if (!route || (req.method !== 'GET' && req.method !== 'POST')) {
      sendError(res, 403, 'forbidden', `${req.method} ${url.pathname} isn't available to tenant metrics.`);
      return;
    }

    const login = req.headers['x-grafana-user'];
    if (typeof login !== 'string' || !login) {
      logger.warn(`Refused ${url.pathname}: no Grafana user.`, LOG_CONTEXT);
      sendError(res, 403, 'forbidden', 'No Grafana user.');
      return;
    }

    let tenants: string[];
    try {
      tenants = await readGrants(login);
    } catch (err) {
      logger.error(`Failed to read grants of ${login}: ${err.message}`, LOG_CONTEXT);
      sendError(res, 503, 'unavailable', 'Tenant access could not be checked.');
      return;
    }
    if (tenants.length === 0) {
      logger.info(`Refused ${url.pathname} for ${login}: no active grant.`, LOG_CONTEXT);
      sendError(res, 403, 'forbidden', 'No tenant access.');
      return;
    }

    let body: Buffer;
    try {
      body = await readBody(req);
    } catch (err) {
      sendError(res, err instanceof BodyTooLargeError ? 413 : 400, 'bad_data', 'The request body could not be read.');
      return;
    }

    // Parameters come from the query string and a form body, as Prometheus reads them.
    const params = url.searchParams;
    const form = req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')
      ? new URLSearchParams(body.toString('utf8'))
      : undefined;
    const all = (name: string) => [...params.getAll(name), ...(form?.getAll(name) ?? [])];

    try {
      if (endpoint === 'query') {
        const queries = all('query');
        if (queries.length !== 1) {
          sendError(res, 400, 'bad_data', 'One query is required.');
          return;
        }
        await checkQuery(queries[0]);
      } else if (endpoint === 'series' || endpoint === 'labels') {
        const selectors = all('match[]');
        if (selectors.length === 0 && endpoint === 'series') {
          sendError(res, 400, 'bad_data', 'match[] is required.');
          return;
        }
        for (const selector of selectors) {
          await checkQuery(selector);
        }
        if (selectors.length === 0) {
          // Label names and values then come only from approved metrics.
          (form ?? params).append('match[]', approvedSelector(approved));
        }
      }
    } catch (err) {
      if (err instanceof InvalidQueryError) {
        sendError(res, 400, 'bad_data', err.message);
      } else if (err instanceof RefusedQueryError) {
        logger.info(`Refused ${url.pathname} for ${login}: ${err.message}`, LOG_CONTEXT);
        sendError(res, 403, 'forbidden', err.message);
      } else {
        logger.error(`Failed to check a query for ${login}: ${err.message}`, LOG_CONTEXT);
        sendError(res, 503, 'unavailable', 'The query could not be checked.');
      }
      return;
    }

    const forwardBody = form ? Buffer.from(form.toString(), 'utf8') : body;
    const search = params.toString();
    const upstream = sendUpstream(
      {
        protocol: upstreamBase.protocol,
        hostname: upstreamBase.hostname,
        port: upstreamBase.port,
        path: `${route.path}${search ? `?${search}` : ''}`,
        method: req.method,
        headers: upstreamHeaders(req.headers, tenants, forwardBody),
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    upstream.on('error', (err) => {
      logger.error(`Failed to reach prom-label-proxy for ${url.pathname}: ${err.message}`, LOG_CONTEXT);
      if (!res.headersSent) {
        sendError(res, 502, 'unavailable', 'Metrics are not available right now.');
      }
    });
    logger.debug(`Forwarding ${url.pathname} for ${login} limited to ${tenants.length} tenant(s).`, LOG_CONTEXT);
    upstream.end(forwardBody.length > 0 ? forwardBody : undefined);
  };
}
