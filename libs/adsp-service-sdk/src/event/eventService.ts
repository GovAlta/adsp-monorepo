import axios from 'axios';
import { Logger } from 'winston';
import { TokenProvider } from '../access';
import { ServiceDirectory } from '../directory';
import { AdspId, adspId } from '../utils';
import type { DomainEvent, DomainEventDefinition } from './event';

/**
 * Interface to the event service for sending domain events.
 *
 * @export
 * @interface EventService
 */
export interface EventService {
  /**
   * Sends a domain event of the service, logging rather than raising a send failure.
   *
   * Domain event sent uses the service name as its namespace.
   *
   * Use this where the event is a side effect of work that has already succeeded and the caller
   * has nothing to do about a failure. Use {@link ConfirmedEventService.sendOrThrow} where the
   * caller needs to know whether the event was accepted.
   *
   * @param {DomainEvent} event
   * @memberof EventService
   */
  send(event: DomainEvent): void;
}

/**
 * Interface to the event service for sending domain events and learning whether they were accepted.
 *
 * `sendOrThrow` is declared here rather than on {@link EventService} so that adding it does not
 * require every existing implementation of that interface to change. The event service provided by
 * the platform capabilities satisfies this interface; a dependency typed against it gets both
 * methods.
 *
 * @export
 * @interface ConfirmedEventService
 * @extends {EventService}
 */
export interface ConfirmedEventService extends EventService {
  /**
   * Sends a domain event of the service, raising a send failure to the caller.
   *
   * Domain event sent uses the service name as its namespace. The rejection carries the response of
   * the failed request, so the caller can tell an event the service rejected from an event service
   * that could not publish it at all.
   *
   * Await the returned promise and handle its rejection. An unhandled rejection terminates the
   * process on current Node versions, and most callers of `send` today do not await it.
   *
   * @param {DomainEvent} event
   * @memberof ConfirmedEventService
   */
  sendOrThrow(event: DomainEvent): Promise<void>;
}

export class EventServiceImpl implements ConfirmedEventService {
  private readonly LOG_CONTEXT = { context: 'EventService' };

  private readonly namespace: string;
  private readonly definitions: string[];

  constructor(
    private readonly isCore: boolean,
    private readonly logger: Logger,
    private readonly directory: ServiceDirectory,
    private readonly tokenProvider: TokenProvider,
    serviceId: AdspId,
    events: DomainEventDefinition[]
  ) {
    this.namespace = serviceId.service;
    this.definitions = events?.map((e) => e.name) || [];
  }

  async send(event: DomainEvent): Promise<void> {
    const sendUrl = await this.resolveSendUrl(event.name);

    try {
      await this.post(sendUrl, event);
    } catch (err) {
      this.logSendFailure(event, err);
    }
  }

  async sendOrThrow(event: DomainEvent): Promise<void> {
    const sendUrl = await this.resolveSendUrl(event.name);

    try {
      await this.post(sendUrl, event);
    } catch (err) {
      // Logged the same way as a swallowed send, so the operator view does not depend on which
      // method the caller chose, then raised so the caller can act on it.
      this.logSendFailure(event, err);
      throw err;
    }
  }

  private async resolveSendUrl(name: string): Promise<URL> {
    if (!this.definitions.includes(name)) {
      throw new Error(`Event ${this.namespace}:${name} is not recognized; only registered events can be sent.`);
    }

    const serviceUrl = await this.directory.getServiceUrl(adspId`urn:ads:platform:event-service:v1`);
    return new URL('v1/events', serviceUrl);
  }

  private async post(sendUrl: URL, { tenantId, ...event }: DomainEvent): Promise<void> {
    const token = await this.tokenProvider.getAccessToken();

    this.logger.debug(`Sending event ${this.namespace}:${event.name} to: ${sendUrl}...`, {
      ...this.LOG_CONTEXT,
      tenant: tenantId?.toString(),
    });

    await axios.post(
      sendUrl.href,
      this.isCore
        ? { ...event, namespace: this.namespace, tenantId: `${tenantId}` }
        : { ...event, namespace: this.namespace },
      { headers: { Authorization: `Bearer ${token}` } }
    );

    this.logger.info(`Sent domain event ${this.namespace}:${event.name}.`, {
      ...this.LOG_CONTEXT,
      tenant: tenantId?.toString(),
    });
  }

  private logSendFailure({ tenantId, name }: DomainEvent, err: unknown): void {
    this.logger.error(`Error encountered on sending of event ${this.namespace}:${name}. ${err}`, {
      ...this.LOG_CONTEXT,
      tenant: tenantId?.toString(),
    });

    if (axios.isAxiosError(err) && err.response?.data?.errorMessage) {
      this.logger.debug(
        `Event send failed with request status ${err.response.status} and error and message: ${err.response.data.errorMessage}`
      );
    }
  }
}
