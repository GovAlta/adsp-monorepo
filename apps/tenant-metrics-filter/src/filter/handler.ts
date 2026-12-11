import { timingSafeEqual } from 'crypto';
import { Request, RequestHandler, Response } from 'express';
import { IncomingHttpHeaders, OutgoingHttpHeaders, request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';
import { pipeline } from 'stream';
import { Logger } from 'winston';
import { GrantReader } from './grants';
import { approvedSelector, checkApprovedMetrics, InvalidQueryError, QueryParser } from './promql';

const LOG_CONTEXT = { context: 'TenantMetricsFilter' };
export const TOKEN_HEADER = 'x-tenant-metrics-token';
const MAX_BODY_BYTES = 1024 * 1024;
const FORM_TYPE = 'application/x-www-form-urlencoded';
// Prometheus's default query timeout, so the filter doesn't give up on a query Prometheus would still answer.
const UPSTREAM_TIMEOUT_MS = 2 * 60 * 1000;
const BASE_URL = 'http://filter';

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
class UpstreamTimeoutError extends Error {}

// The request's path and query, or undefined for a URL that doesn't parse or names a host (//host, /\host, http://host).
function requestUrl(originalUrl: string): URL | undefined {
  try {
    const url = new URL(originalUrl, BASE_URL);
    return url.origin === BASE_URL ? url : undefined;
  } catch {
    return undefined;
  }
}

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

// The only caller headers passed on. Tenant scoping, credentials and body headers from the caller never reach
// prom-label-proxy; the filter sets X-Adsp-Tenant, and the body headers for the form it checked.
const FORWARDED_HEADERS = ['accept', 'accept-encoding', 'user-agent'];

function upstreamHeaders(headers: IncomingHttpHeaders, tenants: string[], form?: Buffer): OutgoingHttpHeaders {
  const result: OutgoingHttpHeaders = { 'x-adsp-tenant': tenants };
  for (const name of FORWARDED_HEADERS) {
    if (headers[name] !== undefined) {
      result[name] = headers[name];
    }
  }
  if (form) {
    result['content-type'] = FORM_TYPE;
    result['content-length'] = form.length;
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
  // How long prom-label-proxy may go without sending anything before the request fails.
  upstreamTimeoutMs?: number;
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
  upstreamTimeoutMs = UPSTREAM_TIMEOUT_MS,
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

  async function handle(req: Request, res: Response) {
    const url = requestUrl(req.originalUrl);
    if (!url) {
      sendError(res, 400, 'bad_data', 'The request URL must be a path.');
      return;
    }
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

    // Prometheus reads a form body on POST only, so any other body would be checked differently from how it's run.
    const isForm = req.method === 'POST' && !!req.is(FORM_TYPE);
    if (body.length > 0 && !isForm) {
      if (req.method === 'POST') {
        sendError(res, 415, 'bad_data', `The request body must be ${FORM_TYPE}.`);
      } else {
        sendError(res, 400, 'bad_data', `A ${req.method} request can't have a body.`);
      }
      return;
    }

    // Parameters come from the query string and a form body, as Prometheus reads them.
    const params = url.searchParams;
    const form = isForm ? new URLSearchParams(body.toString('utf8')) : undefined;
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

    // Only the checked parameters go on: the query string and form are sent as the filter parsed them.
    const forwardBody = form ? Buffer.from(form.toString(), 'utf8') : undefined;
    const search = params.toString();
    const upstream = sendUpstream(
      {
        protocol: upstreamBase.protocol,
        hostname: upstreamBase.hostname,
        port: upstreamBase.port,
        path: `${route.path}${search ? `?${search}` : ''}`,
        method: req.method,
        headers: upstreamHeaders(req.headers, tenants, forwardBody),
        timeout: upstreamTimeoutMs,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode, upstreamRes.headers);
        // On an error either side, pipeline destroys both, so the caller sees a cut-off response, not a complete one.
        pipeline(upstreamRes, res, (err) => {
          if (err) {
            logger.warn(`Response from prom-label-proxy for ${url.pathname} ended early: ${err.message}`, LOG_CONTEXT);
          }
        });
      },
    );
    let callerGone = false;
    res.on('close', () => {
      if (!res.writableFinished) {
        // The caller went away first; stop waiting on prom-label-proxy.
        callerGone = true;
        upstream.destroy();
      }
    });
    upstream.on('timeout', () => upstream.destroy(new UpstreamTimeoutError('timed out')));
    upstream.on('error', (err) => {
      if (callerGone) {
        return;
      }
      logger.error(`Failed to reach prom-label-proxy for ${url.pathname}: ${err.message}`, LOG_CONTEXT);
      if (res.headersSent) {
        res.destroy();
      } else if (err instanceof UpstreamTimeoutError) {
        sendError(res, 504, 'timeout', 'Metrics took too long to answer.');
      } else {
        sendError(res, 502, 'unavailable', 'Metrics are not available right now.');
      }
    });
    logger.debug(`Forwarding ${url.pathname} for ${login} limited to ${tenants.length} tenant(s).`, LOG_CONTEXT);
    upstream.end(forwardBody);
  }

  // Express 4 doesn't catch errors from async handlers; one left unhandled would stop the process.
  return (req, res) => {
    handle(req, res).catch((err) => {
      logger.error(`Failed to handle a ${req.method} request: ${err.message}`, LOG_CONTEXT);
      if (res.headersSent) {
        res.destroy();
      } else {
        sendError(res, 500, 'internal', 'The request could not be handled.');
      }
    });
  };
}
