import type { Attributes, Span } from '@opentelemetry/api';
import type { Request } from 'express';
import { UNMATCHED_ROUTE } from '../utils/route';

/**
 * Tenant attributes for a request span. The tenant is only known once the tenant handler or
 * authentication has run, so read it when the span completes.
 */
export function getTenantAttributes(req: Request): Record<string, string> {
  const tenantId = (req.tenant?.id || req.user?.tenantId)?.toString();
  const tenantName = req.tenant?.name;
  return {
    ...(tenantId ? { 'adsp.tenant.id': tenantId } : {}),
    ...(tenantName ? { 'adsp.tenant.name': tenantName } : {}),
  };
}

/**
 * Name a completed server span from its route template and add the route and tenant attributes.
 *
 * Never names the span from the path: resource IDs in span names become unbounded span metrics labels.
 */
export function applyServerRouteAttributes(
  span: Span,
  req: Request,
  route: string | undefined,
  attributes: Attributes = {},
): void {
  span.updateName(`${req.method} ${route ?? UNMATCHED_ROUTE}`);
  span.setAttributes({ ...attributes, ...(route ? { 'http.route': route } : {}), ...getTenantAttributes(req) });
}
