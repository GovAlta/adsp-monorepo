import { RequestHandler } from 'express';
import { IncomingMessage } from 'http';
import { Logger } from 'winston';

const LOG_CONTEXT = { context: 'GatewayCsrf' };
const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

// The origin a browser request came from: its Origin header, or its Referer's origin when there is no Origin.
function requestOrigin(req: IncomingMessage): string | undefined {
  const value = req.headers.origin ?? req.headers.referer;
  try {
    return value ? new URL(value).origin : undefined;
  } catch {
    return undefined;
  }
}

// A request from the gateway's own pages, which includes Grafana's: they share the gateway's origin.
export const isFromGateway = (req: IncomingMessage, gatewayOrigin: string): boolean =>
  requestOrigin(req) === gatewayOrigin;

/**
 * Refuses requests that change something (POST, PUT, PATCH, DELETE) unless they come from the gateway's own origin.
 * The session cookie is SameSite=Lax, which still lets a page on a sibling subdomain send such requests with the
 * user's session. Browsers send Origin on these requests, and Grafana's requests come from the gateway's origin.
 */
export function createCsrfOriginCheck(logger: Logger, gatewayUrl: string): RequestHandler {
  const gatewayOrigin = new URL(gatewayUrl).origin;
  return (req, res, next) => {
    if (SAFE_METHODS.includes(req.method) || isFromGateway(req, gatewayOrigin)) {
      next();
      return;
    }
    logger.warn(`Refused ${req.method} request from origin ${requestOrigin(req) ?? '(none)'}.`, LOG_CONTEXT);
    res.status(403).json({ errorMessage: 'The request did not come from tenant metrics.' });
  };
}
