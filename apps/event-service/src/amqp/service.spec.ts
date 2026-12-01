import { adspId } from '@abgov/adsp-service-sdk';
import { AmqpConnectionManager } from 'amqp-connection-manager';
import * as HttpStatusCodes from 'http-status-codes';
import type { Logger } from 'winston';
import { AmqpDomainEventService, DEFAULT_PUBLISH_TIMEOUT_MS } from './service';

describe('AmqpDomainEventService', () => {
  const logger: Logger = {
    debug: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
  } as unknown as Logger;

  const event = {
    namespace: 'test',
    name: 'test-started',
    timestamp: new Date(),
    context: {
      value: 'a',
    },
    tenantId: adspId`urn:ads:platform:tenant-service:v2:/tenants/test`,
    correlationId: 'urn:ads:platform:file-service:v1:/files/123',
    payload: {},
    traceparent: '123',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('can be created', () => {
    const connection = {
      on: jest.fn(),
    };
    const service = new AmqpDomainEventService(logger, connection as unknown as AmqpConnectionManager);
    expect(service).toBeTruthy();
  });

  it('can send event', async () => {
    const channel = {
      assertExchange: jest.fn(),
      assertQueue: jest.fn(),
      bindQueue: jest.fn(),
      publish: jest.fn(() => true),
    };

    const connection = {
      on: jest.fn(),
      createChannel: jest.fn(() => channel),
    };

    const service = new AmqpDomainEventService(logger, connection as unknown as AmqpConnectionManager);
    await service.connect();
    await service.send(event);
    expect(channel.publish).toHaveBeenCalledTimes(1);
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('Sent domain event with routing key'));
  });

  it('can raise error when publish returns false (server reject or connection close)', async () => {
    const channel = {
      assertExchange: jest.fn(),
      assertQueue: jest.fn(),
      bindQueue: jest.fn(),
      publish: jest.fn(() => false),
    };

    const connection = {
      on: jest.fn(),
      createChannel: jest.fn(() => channel),
    };

    const service = new AmqpDomainEventService(logger, connection as unknown as AmqpConnectionManager);
    await service.connect();
    await expect(service.send(event)).rejects.toThrow(/Broker rejected the domain event publish./);

    expect(channel.publish).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to publish domain event with routing key')
    );
  });

  it('can raise error with service unavailable status when publish returns false', async () => {
    const channel = {
      assertExchange: jest.fn(),
      assertQueue: jest.fn(),
      bindQueue: jest.fn(),
      publish: jest.fn(() => false),
    };

    const connection = {
      on: jest.fn(),
      createChannel: jest.fn(() => channel),
    };

    const service = new AmqpDomainEventService(logger, connection as unknown as AmqpConnectionManager);
    await service.connect();
    await expect(service.send(event)).rejects.toMatchObject({
      extra: { statusCode: HttpStatusCodes.SERVICE_UNAVAILABLE },
    });
  });

  it('can raise error when publish throws an exception', async () => {
    const publishError = new Error('AMQP connection lost');
    const channel = {
      assertExchange: jest.fn(),
      assertQueue: jest.fn(),
      bindQueue: jest.fn(),
      publish: jest.fn(() => {
        throw publishError;
      }),
    };

    const connection = {
      on: jest.fn(),
      createChannel: jest.fn(() => channel),
    };

    const service = new AmqpDomainEventService(logger, connection as unknown as AmqpConnectionManager);
    await service.connect();
    await expect(service.send(event)).rejects.toMatchObject({
      message: expect.stringContaining('AMQP connection lost'),
      extra: { statusCode: HttpStatusCodes.SERVICE_UNAVAILABLE },
    });

    expect(channel.publish).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('Error encountered on sending domain event'));
  });

  it('bounds the publish so a send does not hang while the broker is unreachable', async () => {
    const channel = {
      assertExchange: jest.fn(),
      assertQueue: jest.fn(),
      bindQueue: jest.fn(),
      publish: jest.fn((..._args: unknown[]) => Promise.resolve(true)),
    };

    const connection = {
      on: jest.fn(),
      createChannel: jest.fn(() => channel),
    };

    const service = new AmqpDomainEventService(logger, connection as unknown as AmqpConnectionManager);
    await service.connect();
    await service.send(event);

    // Without a timeout the channel wrapper queues the publish until the broker returns, so the
    // awaited send never settles and the request hangs instead of answering 503.
    expect(channel.publish.mock.calls[0][3]).toEqual(
      expect.objectContaining({ timeout: DEFAULT_PUBLISH_TIMEOUT_MS })
    );
  });

  it('can publish with a configured timeout', async () => {
    const channel = {
      assertExchange: jest.fn(),
      assertQueue: jest.fn(),
      bindQueue: jest.fn(),
      publish: jest.fn((..._args: unknown[]) => Promise.resolve(true)),
    };

    const connection = {
      on: jest.fn(),
      createChannel: jest.fn(() => channel),
    };

    const service = new AmqpDomainEventService(logger, connection as unknown as AmqpConnectionManager, {}, 2500);
    await service.connect();
    await service.send(event);

    expect(channel.publish.mock.calls[0][3]).toEqual(expect.objectContaining({ timeout: 2500 }));
  });

  it('raises service unavailable when the publish times out', async () => {
    const channel = {
      assertExchange: jest.fn(),
      assertQueue: jest.fn(),
      bindQueue: jest.fn(),
      // What amqp-connection-manager rejects with once publishTimeout elapses.
      publish: jest.fn(() => Promise.reject(new Error('timeout'))),
    };

    const connection = {
      on: jest.fn(),
      createChannel: jest.fn(() => channel),
    };

    const service = new AmqpDomainEventService(logger, connection as unknown as AmqpConnectionManager);
    await service.connect();
    await expect(service.send(event)).rejects.toMatchObject({
      extra: { statusCode: HttpStatusCodes.SERVICE_UNAVAILABLE },
    });
  });

  it('can raise error on send if not connected', async () => {
    const connection = {
      on: jest.fn(),
    };

    const service = new AmqpDomainEventService(logger, connection as unknown as AmqpConnectionManager);
    await expect(service.send(event)).rejects.toThrow(/Service must be connected before events can be sent./);
  });
});
