import { getContextTrace } from '@abgov/adsp-service-sdk';
import { SpanKind, SpanStatusCode, trace as otelTrace } from '@opentelemetry/api';
import type { Span } from '@opentelemetry/api';
import type { DomainEvent } from '@core-services/core-common';
import { AmqpEventSubscriberService, InvalidOperationError } from '@core-services/core-common';
import { AmqpConnectionManager } from 'amqp-connection-manager';
import { Options } from 'amqplib';
import * as dashify from 'dashify';
import * as HttpStatusCodes from 'http-status-codes';
import type { Logger } from 'winston';
import type { DomainEventService } from '../event';

// A publish to a healthy broker settles in single-digit milliseconds. The channel wrapper queues a
// publish while the broker is unreachable and waits forever by default, so an awaited send would hang
// the request instead of answering it. This bounds that wait: generous for a loaded broker, far short
// of any client's patience. Overridable per environment via AMQP_PUBLISH_TIMEOUT_MS.
export const DEFAULT_PUBLISH_TIMEOUT_MS = 10000;

export class AmqpDomainEventService extends AmqpEventSubscriberService implements DomainEventService {
  private readonly publishTimeoutMs: number;

  constructor(
    logger: Logger,
    connection: AmqpConnectionManager,
    consumerOptions: Options.Consume = {},
    publishTimeoutMs: number = DEFAULT_PUBLISH_TIMEOUT_MS
  ) {
    super('event-log', logger, connection, consumerOptions);
    this.publishTimeoutMs = publishTimeoutMs;
  }

  // A failed publish loses the event, and the sender is the only party that can retry it, so a
  // rejected or unconfirmed publish is raised rather than only logged.
  async send(event: DomainEvent): Promise<void> {
    if (!this.connected) {
      throw new InvalidOperationError('Service must be connected before events can be sent.', {
        statusCode: HttpStatusCodes.SERVICE_UNAVAILABLE,
      });
    }

    const routingKey = this.getRoutingKey(event);
    const { namespace, name } = event;

    // This is the platform's domain event publish path and it overrides the base class enqueue, so
    // it needs its own producer span. Named for the exchange rather than the routing key, since the
    // routing key embeds the tenant URN and would grow the span name set with tenants.
    await otelTrace
      .getTracer('event-service.amqp')
      .startActiveSpan(
        'publish domain-events',
        {
          kind: SpanKind.PRODUCER,
          attributes: {
            'messaging.system': 'rabbitmq',
            'messaging.operation': 'publish',
            'messaging.destination.name': 'domain-events',
            'messaging.rabbitmq.routing_key': routingKey,
            'adsp.event.namespace': namespace,
            'adsp.event.name': name,
          },
        },
        (span) => this.publishWithin(span, event, routingKey)
      );
  }

  private async publishWithin(span: Span, event: DomainEvent, routingKey: string): Promise<void> {
    const { namespace, name, timestamp, tenantId, correlationId, context, payload } = event;
    // Read inside the producer span so the propagated traceparent points at the publish, making the
    // consumer a child of the send rather than of whatever span was active upstream.
    const trace = getContextTrace();

    try {
      let sent: boolean;
      try {
        sent = await this.channel.publish('domain-events', routingKey, Buffer.from(JSON.stringify(payload)), {
          contentType: 'application/json',
          headers: {
            namespace,
            name,
            tenantId: `${tenantId}`,
            correlationId,
            context,
            timestamp: timestamp.toISOString(),
            traceparent: trace?.toString(),
          },
          correlationId,
          timeout: this.publishTimeoutMs,
        });
      } catch (err) {
        this.logger.error(`Error encountered on sending domain event: ${err}`);
        span.recordException(err instanceof Error ? err : String(err));
        span.setStatus({ code: SpanStatusCode.ERROR, message: err instanceof Error ? err.message : String(err) });

        // Whatever went wrong, the event did not reach the broker, so the sender can retry it. The
        // underlying error is on the log and the span; the caller gets the one fact it can act on.
        throw new InvalidOperationError(`Domain event publish failed: ${err instanceof Error ? err.message : err}`, {
          statusCode: HttpStatusCodes.SERVICE_UNAVAILABLE,
        });
      }

      if (!sent) {
        this.logger.error(
          `Failed to publish domain event with routing key '${routingKey}' due to server reject or close of connection.`
        );
        span.setStatus({ code: SpanStatusCode.ERROR, message: 'broker rejected the publish' });
        throw new InvalidOperationError('Broker rejected the domain event publish.', {
          statusCode: HttpStatusCodes.SERVICE_UNAVAILABLE,
        });
      }

      this.logger.debug(`Sent domain event with routing key: ${routingKey}`);
    } finally {
      span.end();
    }
  }

  private getRoutingKey({ namespace, name, tenantId }: DomainEvent) {
    return `${dashify(namespace)}.${dashify(name)}.${tenantId}`;
  }
}
