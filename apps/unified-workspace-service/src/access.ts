import type { RequestHandler } from 'express';
import type { PlatformRole } from './session/router';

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
