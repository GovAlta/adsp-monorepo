import { Router } from 'express';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'adsp-otel-demo', timestamp: new Date().toISOString() });
});

healthRouter.get('/ready', (_req, res) => {
  res.json({ status: 'ready' });
});
