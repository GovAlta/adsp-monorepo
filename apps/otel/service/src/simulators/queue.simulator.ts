/**
 * queue.simulator.ts
 *
 * Simulates RabbitMQ span creation using the ADSP convention.
 * Since amqplib auto-instrumentation is not installed, spans are created
 * manually — matching the pattern that @opentelemetry/instrumentation-amqplib
 * would emit automatically.
 *
 * ADSP context: event-service publishes domain events onto RabbitMQ exchanges.
 * Each service that wants to react (e.g. notification-service) binds a queue.
 */

import { trace, SpanKind, SpanStatusCode, propagation, context } from '@opentelemetry/api';

const tracer = trace.getTracer('adsp-otel-demo');

export interface PublishResult {
  messageId: string;
  exchange: string;
  routingKey: string;
  traceId: string;
}

/** Simulate publishing a domain event to a RabbitMQ exchange. */
export async function simulateEventPublish(
  namespace: string,
  eventName: string,
  tenantId: string,
  payload: Record<string, unknown> = {},
): Promise<PublishResult> {
  const exchange = `${namespace}-events`;
  const routingKey = `${namespace}:${eventName}`;
  const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2)}`;

  return tracer.startActiveSpan(
    `${exchange} send`,
    {
      kind: SpanKind.PRODUCER,
      attributes: {
        'messaging.system': 'rabbitmq',
        'messaging.operation': 'publish',
        'messaging.destination.name': exchange,
        'messaging.destination.kind': 'exchange',
        'messaging.rabbitmq.routing_key': routingKey,
        'messaging.message.id': messageId,
        'adsp.event.namespace': namespace,
        'adsp.event.name': eventName,
        'adsp.tenant_id': tenantId,
      },
    },
    async (span) => {
      // Inject W3C traceparent into message headers so consumers can continue the trace
      const headers: Record<string, string> = {};
      propagation.inject(context.active(), headers);

      await sleep(5 + Math.random() * 10);

      span.addEvent('message.published', {
        'messaging.message.id': messageId,
        'adsp.payload_size': JSON.stringify(payload).length,
      });
      span.setStatus({ code: SpanStatusCode.OK });
      span.end();

      return {
        messageId,
        exchange,
        routingKey,
        traceId: span.spanContext().traceId,
      };
    },
  );
}

/** Simulate a consumer receiving and processing a domain event. */
export async function simulateEventConsume(
  queue: string,
  namespace: string,
  eventName: string,
  tenantId: string,
  propagatedHeaders: Record<string, string> = {},
): Promise<void> {
  // Extract parent context from message headers (cross-service correlation)
  const parentContext = propagation.extract(context.active(), propagatedHeaders);

  return context.with(parentContext, () =>
    tracer.startActiveSpan(
      `${queue} process`,
      {
        kind: SpanKind.CONSUMER,
        attributes: {
          'messaging.system': 'rabbitmq',
          'messaging.operation': 'process',
          'messaging.destination.name': queue,
          'messaging.destination.kind': 'queue',
          'adsp.event.namespace': namespace,
          'adsp.event.name': eventName,
          'adsp.tenant_id': tenantId,
        },
      },
      async (span) => {
        await sleep(10 + Math.random() * 20);

        span.addEvent('handler.invoked', {
          'adsp.handler': `${namespace}.${eventName}Handler`,
        });

        if (Math.random() < 0.05) {
          span.recordException(new Error(`Handler failed for ${eventName}`));
          span.setStatus({ code: SpanStatusCode.ERROR, message: 'Handler threw' });
        } else {
          span.setStatus({ code: SpanStatusCode.OK });
        }

        span.end();
      },
    ),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
