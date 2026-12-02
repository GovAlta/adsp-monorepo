/**
 * metrics.router.ts
 *
 * Demo endpoints for ADSP business metrics.
 * Each endpoint increments real OTel counters/histograms visible in Prometheus + Grafana.
 */

import { Router } from 'express';
import type { AdspBusinessMetrics } from '../metrics/business.metrics';

export function createMetricsRouter(m: AdspBusinessMetrics): Router {
  const router = Router();

  // Current metric snapshot
  router.get('/', (_req, res) => {
    res.json({
      message: 'Fire POST requests at the sub-endpoints to generate metrics',
      endpoints: [
        'POST /metrics/form-submit',
        'POST /metrics/pdf-generate',
        'POST /metrics/event-publish',
        'POST /metrics/notification-send',
        'POST /metrics/file-upload',
        'POST /metrics/script-run',
        'GET  /metrics/ws-connect',
        'GET  /metrics/ws-disconnect',
      ],
    });
  });

  router.post('/form-submit', (req, res) => {
    const tenantId = (req.body?.tenantId as string) || 'tenant-demo';
    const formId = (req.body?.formId as string) || `form-${Date.now()}`;
    const durationMs = 50 + Math.random() * 200;

    m.formSubmissions.add(1, { 'adsp.tenant_id': tenantId, 'adsp.form_id': formId });
    m.formSubmissionDuration.record(durationMs, { 'adsp.tenant_id': tenantId });
    m.formDrafts.add(-1, { 'adsp.tenant_id': tenantId });

    res.json({ message: 'form submission recorded', tenantId, formId, durationMs });
  });

  router.post('/pdf-generate', (req, res) => {
    const tenantId = (req.body?.tenantId as string) || 'tenant-demo';
    const jobId = `pdf-${Date.now()}`;
    const durationMs = 500 + Math.random() * 4500;
    const success = Math.random() > 0.1;

    m.pdfGenerationsQueued.add(1, { 'adsp.tenant_id': tenantId });
    if (success) {
      m.pdfGenerationsCompleted.add(1, { 'adsp.tenant_id': tenantId });
      m.pdfGenerationDuration.record(durationMs, { 'adsp.tenant_id': tenantId, 'adsp.pdf.status': 'success' });
    } else {
      m.pdfGenerationsFailed.add(1, { 'adsp.tenant_id': tenantId, 'adsp.failure_reason': 'timeout' });
    }

    res.json({ message: 'pdf generation recorded', tenantId, jobId, success, durationMs });
  });

  router.post('/event-publish', (req, res) => {
    const tenantId = (req.body?.tenantId as string) || 'tenant-demo';
    const namespace = (req.body?.namespace as string) || 'form-service';
    const eventName = (req.body?.eventName as string) || 'form-submitted';

    m.eventsPublished.add(1, {
      'adsp.tenant_id': tenantId,
      'adsp.event.namespace': namespace,
      'adsp.event.name': eventName,
    });
    m.eventsRouted.add(1, { 'adsp.tenant_id': tenantId, 'adsp.event.namespace': namespace });
    m.eventQueueDepth.add(1, { 'adsp.tenant_id': tenantId, 'adsp.exchange': `${namespace}-events` });
    setTimeout(
      () => m.eventQueueDepth.add(-1, { 'adsp.tenant_id': tenantId, 'adsp.exchange': `${namespace}-events` }),
      500,
    );

    res.json({ message: 'event published', tenantId, namespace, eventName });
  });

  router.post('/notification-send', (req, res) => {
    const tenantId = (req.body?.tenantId as string) || 'tenant-demo';
    const channel = (req.body?.channel as string) || 'email';
    const durationMs = 20 + Math.random() * 100;
    const success = Math.random() > 0.05;

    if (success) {
      m.notificationsSent.add(1, { 'adsp.tenant_id': tenantId, 'adsp.notification.channel': channel });
      m.notificationDeliveryDuration.record(durationMs, {
        'adsp.tenant_id': tenantId,
        'adsp.notification.channel': channel,
      });
    } else {
      m.notificationsFailed.add(1, {
        'adsp.tenant_id': tenantId,
        'adsp.notification.channel': channel,
        'adsp.failure_reason': 'invalid_address',
      });
    }

    res.json({ message: 'notification recorded', tenantId, channel, success });
  });

  router.post('/file-upload', (req, res) => {
    const tenantId = (req.body?.tenantId as string) || 'tenant-demo';
    const bytes = parseInt((req.body?.bytes as string) || '1024', 10);
    const fileType = (req.body?.type as string) || 'pdf';

    m.fileUploads.add(1, { 'adsp.tenant_id': tenantId, 'adsp.file.type': fileType });
    m.fileUploadBytes.record(bytes, { 'adsp.tenant_id': tenantId, 'adsp.file.type': fileType });

    res.json({ message: 'file upload recorded', tenantId, bytes, fileType });
  });

  router.post('/script-run', (req, res) => {
    const tenantId = (req.body?.tenantId as string) || 'tenant-demo';
    const scriptId = (req.body?.scriptId as string) || `script-${Date.now()}`;
    const durationMs = 100 + Math.random() * 900;
    const failed = Math.random() < 0.1;

    m.scriptExecutions.add(1, { 'adsp.tenant_id': tenantId, 'adsp.script_id': scriptId });
    m.scriptExecutionDuration.record(durationMs, { 'adsp.tenant_id': tenantId });
    if (failed) m.scriptFailures.add(1, { 'adsp.tenant_id': tenantId, 'adsp.failure_reason': 'timeout' });

    res.json({ message: 'script execution recorded', tenantId, scriptId, failed, durationMs });
  });

  router.get('/ws-connect', (req, res) => {
    const tenantId = (req.query['tenant'] as string) || 'tenant-demo';
    m.wsConnections.add(1, { 'adsp.tenant_id': tenantId });
    m.activeTenants.add(0, { 'adsp.tenant_id': tenantId });
    res.json({ message: 'WebSocket connection registered', tenantId });
  });

  router.get('/ws-disconnect', (req, res) => {
    const tenantId = (req.query['tenant'] as string) || 'tenant-demo';
    m.wsConnections.add(-1, { 'adsp.tenant_id': tenantId });
    res.json({ message: 'WebSocket disconnect registered', tenantId });
  });

  return router;
}
