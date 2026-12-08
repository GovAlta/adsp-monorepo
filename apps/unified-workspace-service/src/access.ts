import type { RequestHandler } from 'express';

export const requireSignIn: RequestHandler = (req, res, next) => {
  if (!req.session?.user) {
    res.status(401).json({ error: 'Sign-in required.' });
    return;
  }
  next();
};

export const requirePlatformRole: RequestHandler = (req, res, next) => {
  const role = req.session?.user?.platformRole;
  if (role !== 'admin' && role !== 'operator') {
    res.status(403).json({ error: 'Platform admin or operator role required.' });
    return;
  }
  next();
};
