import type { RequestHandler, Response } from 'express';
import { getMemberships } from './adsp/memberships';

export type PlatformRole = 'admin' | 'operator' | 'none';

export const isPlatformRole = (role: PlatformRole | undefined) => role === 'admin' || role === 'operator';

export const requireSignIn: RequestHandler = (req, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: 'Sign-in required.' });
    return;
  }
  next();
};

export const requirePlatformRole: RequestHandler = (req, res, next) => {
  if (!isPlatformRole(req.user?.platformRole)) {
    res.status(403).json({ error: 'Platform admin or operator role required.' });
    return;
  }
  next();
};

export const requirePlatformAdmin: RequestHandler = (req, res, next) => {
  if (req.user?.platformRole !== 'admin') {
    res.status(403).json({ error: 'Platform admin role required.' });
    return;
  }
  next();
};

export interface TenantReaderRole {
  service: string;
  role: string;
}

export const AUDIT_READER: TenantReaderRole = { service: 'audit-service', role: 'audit-reader' };
export const VALUE_READER: TenantReaderRole = { service: 'value-service', role: 'value-reader' };
export const FEEDBACK_READER: TenantReaderRole = { service: 'feedback-service', role: 'feedback-reader' };
export const FORM_ADMIN: TenantReaderRole = { service: 'form-service', role: 'form-admin' };

export interface TenantScope {
  allows(tenant: { id: string; realm: string }): boolean;
}

export async function resolveTenantScope(user: Express.User, reader: TenantReaderRole): Promise<TenantScope> {
  if (user.platformRole === 'admin') {
    return { allows: () => true };
  }
  const memberships = (await getMemberships(user.token?.bearer)) ?? [];
  const requiredRole = `urn:ads:platform:${reader.service}:${reader.role}`;
  const realms = new Set(memberships.filter(({ roles }) => roles.includes(requiredRole)).map(({ realm }) => realm));
  return { allows: (tenant) => realms.has(tenant.realm) };
}

export function refuseMissingRole(res: Response, { role }: TenantReaderRole): Response {
  return res.status(403).json({ error: `The ${role} role is required in the tenant.`, role });
}
