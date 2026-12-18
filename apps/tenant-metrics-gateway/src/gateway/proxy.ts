import { toTenantMetricLabel } from '@abgov/adsp-service-sdk';
import { Request, RequestHandler, Response } from 'express';
import { IncomingHttpHeaders, IncomingMessage } from 'http';
import * as httpProxy from 'http-proxy';
import { Socket } from 'net';
import { Logger } from 'winston';
import { activeGrants, noAccess } from './access';
import { isFromGateway } from './csrf';
import { SESSION_COOKIE } from './session';
import { GatewayUser } from './types';

const LOG_CONTEXT = { context: 'GrafanaProxy' };

// Grafana's auth proxy trusts X-WEBAUTH-*, so these and other identity headers from the browser never reach it.
const IDENTITY_HEADER = /^(x-webauth-|x-grafana-|x-adsp-|authorization$|x-forwarded-user$|x-remote-user$)/i;

// Header values must be printable ASCII here, so accents are dropped (José becomes Jose) and anything else is a '?'.
export function toHeaderValue(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '?');
}

function withoutCookie(header: string | undefined, name: string): string | undefined {
  const cookies = (header ?? '')
    .split(';')
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie && !cookie.startsWith(`${name}=`));
  return cookies.length > 0 ? cookies.join('; ') : undefined;
}

/**
 * Replaces any identity headers on a request to Grafana with the signed-in user's, and drops the gateway's session
 * cookie, which Grafana has no use for. Grafana signs in X-WEBAUTH-USER as a Viewer.
 */
export function setGrafanaIdentity(headers: IncomingHttpHeaders, user: GatewayUser): void {
  for (const name of Object.keys(headers)) {
    if (IDENTITY_HEADER.test(name)) {
      delete headers[name];
    }
  }
  const cookie = withoutCookie(headers.cookie, SESSION_COOKIE);
  if (cookie) {
    headers.cookie = cookie;
  } else {
    delete headers.cookie;
  }
  headers['x-webauth-user'] = user.login;
  headers['x-webauth-name'] = toHeaderValue(user.name);
  headers['x-webauth-role'] = 'Viewer';
}

export interface GrafanaProxy {
  // After the access check: proxies the request to Grafana as the signed-in user.
  web: RequestHandler;
  // For the server's upgrade event: proxies a WebSocket (Grafana Live) for a signed-in user with grants.
  upgrade(req: IncomingMessage, socket: Socket, head: Buffer): void;
}

interface GrafanaProxyProps {
  logger: Logger;
  grafanaUrl: string;
  // Public URL of the gateway: WebSockets are only accepted from its pages.
  gatewayUrl: string;
  // The gateway's session middleware, to read the session of a WebSocket upgrade.
  sessionMiddleware: RequestHandler;
}

export function createGrafanaProxy({
  logger,
  grafanaUrl,
  gatewayUrl,
  sessionMiddleware,
}: GrafanaProxyProps): GrafanaProxy {
  const gatewayOrigin = new URL(gatewayUrl).origin;
  const proxy = httpProxy.createProxyServer({ target: grafanaUrl, ws: true, xfwd: true });
  proxy.on('error', (err, req, target) => {
    logger.warn(`Failed to proxy ${req.method} ${req.url?.split('?')[0]} to Grafana: ${err.message}`, LOG_CONTEXT);
    if (target instanceof Socket) {
      target.destroy();
    } else {
      const res = target as Response;
      if (!res.headersSent) {
        res.status(502).type('text').send('Tenant Grafana is not available. Try again in a minute.');
      }
    }
  });

  return {
    web(req, res) {
      const user = req.session.user;
      if (!user) {
        res.sendStatus(401);
        return;
      }
      setGrafanaIdentity(req.headers, user);
      proxy.web(req, res);
    },
    upgrade(req, socket, head) {
      socket.on('error', () => socket.destroy());
      // The session cookie also comes with a WebSocket opened by a page on a sibling subdomain; browsers always send
      // Origin with one.
      if (!isFromGateway(req, gatewayOrigin)) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      // Express doesn't run for upgrades, so the session is read with the middleware directly.
      sessionMiddleware(req as Request, {} as Response, (err?: unknown) => {
        const request = req as Request;
        const user = request.session?.user;
        if (err || !user || activeGrants(request).length === 0) {
          socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
          return;
        }
        setGrafanaIdentity(req.headers, user);
        proxy.ws(req, socket, head);
      });
    },
  };
}

interface OpenHandlerProps {
  // Where to land in tenant Grafana, e.g. the Tenant Usage Overview (/d/adsp-tenant-usage-overview).
  dashboardPath: string;
  // Name of the dashboard's tenant variable.
  tenantVariable?: string;
}

/**
 * Opens the dashboard for the tenant in `tenant` (a tenant ID or URN), or for every tenant the user may view. Choosing
 * a tenant here doesn't grant it: one the user has no grant for is refused.
 */
export function createOpenHandler({ dashboardPath, tenantVariable = 'tenant' }: OpenHandlerProps): RequestHandler {
  return (req, res) => {
    const grants = activeGrants(req);
    const { tenant } = req.query;
    const requested = typeof tenant === 'string' ? toTenantMetricLabel(tenant) : undefined;
    if (tenant !== undefined && !grants.some(({ tenantId }) => tenantId === requested)) {
      noAccess(
        req,
        res,
        403,
        "You don't have access to this tenant's usage metrics. Ask a tenant admin to give you the tenant-metrics-viewer role.",
      );
      return;
    }

    const params = new URLSearchParams();
    for (const tenantId of requested ? [requested] : grants.map(({ tenantId }) => tenantId)) {
      params.append(`var-${tenantVariable}`, tenantId);
    }
    res.redirect(`${dashboardPath}?${params}`);
  };
}
