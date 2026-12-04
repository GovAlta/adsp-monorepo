import type { Attributes, Meter } from '@opentelemetry/api';
import type { Notification, NotificationWorkItem } from './types';

export interface NotificationMetrics {
  recordRequested(notification: Notification): void;
  recordSent(notification: NotificationWorkItem): void;
  recordSendFailure(notification: NotificationWorkItem, terminal: boolean): void;
}

export const PROCESSING_DURATION_BUCKETS = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600];

// The trailing segment of the tenant URN, e.g. 64d4eef5abc788a358dece8c.
function toTenantLabel(tenantId: unknown): string {
  return (
    String(tenantId ?? '')
      .split('/')
      .pop() || 'unknown'
  );
}

function toChannelAttributes({ tenantId, channel }: Notification): Attributes {
  return { adsp_tenant_id: toTenantLabel(tenantId), channel };
}

function toTypeAttributes(notification: Notification): Attributes {
  return { ...toChannelAttributes(notification), notification_type_id: notification.type.id };
}

function getProcessingSeconds({ generatedAt }: NotificationWorkItem, now: number): number | undefined {
  const generated = generatedAt ? new Date(generatedAt).getTime() : NaN;
  // Work items enqueued before generatedAt was added have no start time to measure from.
  if (Number.isNaN(generated)) {
    return undefined;
  }
  // Worker replicas can disagree slightly on the clock; a send is never faster than instant.
  return Math.max(0, (now - generated) / 1000);
}

// Reports the maximum recorded per series since the previous collection.
function createWindowMaxGauge(meter: Meter | undefined, name: string, description: string) {
  const gauge = meter?.createObservableGauge(name, { description, unit: 's' });
  const windowMax = new Map<string, { attributes: Attributes; value: number }>();
  // Cumulative export repeats the last value of an unobserved series, so a window without records reports 0, not a stale max.
  gauge?.addCallback((result) => {
    for (const entry of windowMax.values()) {
      result.observe(entry.value, entry.attributes);
      entry.value = 0;
    }
  });

  return {
    record: (key: string, attributes: Attributes, value: number) => {
      if (!gauge) {
        return;
      }
      const current = windowMax.get(key);
      if (!current) {
        windowMax.set(key, { attributes, value });
      } else if (value > current.value) {
        current.value = value;
      }
    },
  };
}

export function createNotificationMetrics(meter: Meter | undefined, now: () => number = Date.now): NotificationMetrics {
  const requested = meter?.createCounter('adsp.notification.requested', {
    description: 'Notification work items generated and queued for sending.',
    unit: '{notification}',
  });
  const sent = meter?.createCounter('adsp.notification.sent', {
    description: 'Notifications accepted by the channel provider (not confirmation of delivery).',
    unit: '{notification}',
  });
  const failures = meter?.createCounter('adsp.notification.send.failures', {
    description: 'Failed provider send attempts; terminal is true when no retry follows.',
    unit: '{attempt}',
  });
  const duration = meter?.createHistogram('adsp.notification.processing.duration', {
    description: 'Time from notification generation to acceptance by the channel provider.',
    unit: 's',
    advice: { explicitBucketBoundaries: PROCESSING_DURATION_BUCKETS },
  });
  const durationMax = createWindowMaxGauge(
    meter,
    'adsp.notification.processing.duration.max',
    'Maximum processing duration observed since the previous collection.',
  );

  return {
    recordRequested: (notification) => requested?.add(1, toTypeAttributes(notification)),
    recordSent: (notification) => {
      sent?.add(1, toTypeAttributes(notification));
      const seconds = getProcessingSeconds(notification, now());
      if (seconds !== undefined) {
        const attributes = toChannelAttributes(notification);
        duration?.record(seconds, attributes);
        durationMax.record(`${attributes.adsp_tenant_id}|${attributes.channel}`, attributes, seconds);
      }
    },
    recordSendFailure: (notification, terminal) =>
      failures?.add(1, { ...toTypeAttributes(notification), terminal: String(terminal) }),
  };
}
