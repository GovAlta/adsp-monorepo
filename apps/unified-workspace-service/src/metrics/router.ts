import { Router } from 'express';

const PLATFORM_SERVICES = [
  'Form Service',
  'File Service',
  'Notification Service',
  'PDF Service',
  'Event Service',
  'Status Service',
  'Calendar Service',
  'Configuration Service',
  'Directory Service',
];

export function createMetricsRouter(): Router {
  const router = Router();

  router.get('/platform', (_req, res) => {
    const services = PLATFORM_SERVICES.map((name) => ({
      name,
      activeTenants: Math.floor(Math.random() * 25 + 5),
      adoptionPercent: Math.floor(Math.random() * 80 + 20),
      requestVolume30d: Math.floor(Math.random() * 50000 + 5000),
      successRate: (95 + Math.random() * 5).toFixed(2),
      trend: Array.from({ length: 7 }, () => Math.floor(Math.random() * 5000 + 2000)),
    }));
    res.json({ services, generatedAt: new Date().toISOString() });
  });

  router.get('/tenant/:id', (req, res) => {
    const { id } = req.params;
    res.json({
      tenantId: id,
      requestVolume30d: Math.floor(Math.random() * 10000 + 1000),
      activeUsers30d: Math.floor(Math.random() * 200 + 20),
      formSubmissions30d: Math.floor(Math.random() * 500 + 50),
      filesUploaded30d: Math.floor(Math.random() * 300 + 30),
      generatedAt: new Date().toISOString(),
    });
  });

  return router;
}
