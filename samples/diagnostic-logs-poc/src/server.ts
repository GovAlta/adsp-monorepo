import express from 'express';
import path from 'path';
import { writeDiagnostic, shutdown } from './telemetry';

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'src', 'public')));

const TENANTS = ['tenant-a', 'tenant-b'];

const SCENARIOS = [
  {
    id: 'pdf-template-not-found',
    label: 'Submit form — missing PDF template',
    level: 'error' as const,
    code: 'pdf.template-not-found',
    message: 'PDF template "intake-v2" was not found.',
    operation: 'submit-form',
    metadata: { templateId: 'intake-v2' },
  },
  {
    id: 'notification-send-failed',
    label: 'Send notification — delivery failed',
    level: 'warn' as const,
    code: 'notification.send-failed',
    message: 'Email notification could not be delivered.',
    operation: 'send-notification',
    metadata: { channel: 'email', provider: 'notify-api' },
  },
  {
    id: 'script-execution-timeout',
    label: 'Run script — execution timeout',
    level: 'error' as const,
    code: 'script.execution-timeout',
    message: 'Script "calculate-eligibility" exceeded the 30-second limit.',
    operation: 'execute-script',
    metadata: { scriptId: 'calculate-eligibility', limitSeconds: '30' },
  },
  {
    id: 'export-storage-unavailable',
    label: 'Export data — storage unavailable',
    level: 'warn' as const,
    code: 'export.storage-unavailable',
    message: 'Export could not be written: target storage is unavailable.',
    operation: 'export-data',
    metadata: { exportType: 'csv' },
  },
  {
    id: 'webhook-delivery-failed',
    label: 'Push event — webhook unreachable',
    level: 'warn' as const,
    code: 'push.webhook-delivery-failed',
    message: 'Webhook delivery failed after 3 attempts.',
    operation: 'deliver-webhook',
    metadata: { attempts: '3', httpStatus: '503' },
  },
];

app.get('/api/config', (_req, res) => {
  res.json({ tenants: TENANTS, scenarios: SCENARIOS });
});

app.post('/api/diagnostic', (req, res) => {
  const { tenant, scenarioId } = req.body as { tenant: string; scenarioId: string };

  if (!TENANTS.includes(tenant)) {
    return res.status(400).json({ error: 'unknown tenant' });
  }

  const scenario = SCENARIOS.find((s) => s.id === scenarioId);
  if (!scenario) {
    return res.status(400).json({ error: 'unknown scenario' });
  }

  writeDiagnostic(tenant, {
    level: scenario.level,
    code: scenario.code,
    message: scenario.message,
    operation: scenario.operation,
    metadata: scenario.metadata as unknown as Record<string, string> | undefined,
  });

  const entry = {
    tenant,
    code: scenario.code,
    level: scenario.level,
    message: scenario.message,
    timestamp: new Date().toISOString(),
  };

  console.log(`[${entry.level.toUpperCase()}] ${tenant} ${entry.code}: ${entry.message}`);
  res.json(entry);
});

const port = process.env.PORT ?? 3000;
const server = app.listen(port, () => console.log(`Listening on :${port}`));

process.on('SIGTERM', async () => {
  server.close();
  await shutdown();
});
