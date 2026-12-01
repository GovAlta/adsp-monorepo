import axios, { AxiosResponse } from 'axios';
import { Logger } from 'winston';
import { adspId } from '../utils';
import { EventServiceImpl } from './eventService';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;
const { AxiosError } = jest.requireActual('axios');

describe('EventService', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const logger: Logger = {
    debug: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
  } as unknown as Logger;

  const directoryMock = {
    getServiceUrl: jest.fn(() => Promise.resolve(new URL('http://totally-real-directory'))),
    getResourceUrl: jest.fn(),
  };

  const tokenProviderMock = {
    getAccessToken: jest.fn(),
  };

  beforeEach(() => {
    axiosMock.get.mockReset();
    axiosMock.put.mockReset();
    axiosMock.post.mockReset();
  });

  it('can be created', () => {
    const service = new EventServiceImpl(
      true,
      logger,
      directoryMock,
      tokenProviderMock,
      adspId`urn:ads:platform:test-service`,
      []
    );
    expect(service).toBeTruthy();
  });

  it('can send event', async () => {
    const service = new EventServiceImpl(
      true,
      logger,
      directoryMock,
      tokenProviderMock,
      adspId`urn:ads:platform:test-service`,
      [
        {
          name: 'test-event',
          description: 'signalled when unit testing',
          payloadSchema: {
            type: 'object',
          },
        },
      ]
    );

    const event = {
      tenantId,
      name: 'test-event',
      timestamp: new Date(),
      payload: {},
    };

    await service.send(event);

    expect(axiosMock.post).toHaveBeenCalledTimes(1);
    expect(axiosMock.post.mock.calls[0][1]).toStrictEqual({
      ...event,
      namespace: 'test-service',
      tenantId: tenantId.toString(),
    });
  });

  it('can send event as tenant', async () => {
    const service = new EventServiceImpl(
      false,
      logger,
      directoryMock,
      tokenProviderMock,
      adspId`urn:ads:platform:test-service`,
      [
        {
          name: 'test-event',
          description: 'signalled when unit testing',
          payloadSchema: {
            type: 'object',
          },
        },
      ]
    );

    const event = {
      name: 'test-event',
      timestamp: new Date(),
      payload: {},
    };

    await service.send(event);

    expect(axiosMock.post).toHaveBeenCalledTimes(1);
    expect(axiosMock.post.mock.calls[0][1]).toStrictEqual({
      namespace: 'test-service',
      name: event.name,
      timestamp: event.timestamp,
      payload: event.payload,
    });
  });

  it('fails for send of unknown event', async () => {
    const service = new EventServiceImpl(
      true,
      logger,
      directoryMock,
      tokenProviderMock,
      adspId`urn:ads:platform:test-service`,
      []
    );

    await expect(
      service.send({
        tenantId,
        name: 'test-event',
        timestamp: new Date(),
        payload: {},
      })
    ).rejects.toThrow(/Event test-service:test-event is not recognized; only registered events can be sent./);
  });

  it('can handle send error', async () => {
    const service = new EventServiceImpl(
      true,
      logger,
      directoryMock,
      tokenProviderMock,
      adspId`urn:ads:platform:test-service`,
      [
        {
          name: 'test-event',
          description: 'signalled when unit testing',
          payloadSchema: {
            type: 'object',
          },
        },
      ]
    );

    axiosMock.post.mockRejectedValue(new Error('oh noes!'));

    const event = {
      tenantId,
      name: 'test-event',
      timestamp: new Date(),
      payload: {},
    };

    await service.send(event);

    expect(axiosMock.post).toHaveBeenCalledTimes(1);
  });

  it('can handle send error and log axios response', async () => {
    const service = new EventServiceImpl(
      true,
      logger,
      directoryMock,
      tokenProviderMock,
      adspId`urn:ads:platform:test-service`,
      [
        {
          name: 'test-event',
          description: 'signalled when unit testing',
          payloadSchema: {
            type: 'object',
          },
        },
      ]
    );

    axiosMock.isAxiosError.mockReturnValueOnce(true);
    axiosMock.post.mockRejectedValue(
      new AxiosError('oh noes!', '400', null, null, {
        data: { errorMessage: 'Oh noes! with details' },
      } as unknown as AxiosResponse)
    );

    const event = {
      tenantId,
      name: 'test-event',
      timestamp: new Date(),
      payload: {},
    };

    await service.send(event);

    expect(axiosMock.post).toHaveBeenCalledTimes(1);
  });
  describe('sendOrThrow', () => {
    const definedService = () =>
      new EventServiceImpl(
        true,
        logger,
        directoryMock,
        tokenProviderMock,
        adspId`urn:ads:platform:test-service`,
        [
          {
            name: 'test-event',
            description: 'signalled when unit testing',
            payloadSchema: {
              type: 'object',
            },
          },
        ]
      );

    const event = () => ({
      tenantId,
      name: 'test-event',
      timestamp: new Date(),
      payload: {},
    });

    it('can send event', async () => {
      const service = definedService();
      const sent = event();

      await service.sendOrThrow(sent);

      expect(axiosMock.post).toHaveBeenCalledTimes(1);
      expect(axiosMock.post.mock.calls[0][1]).toStrictEqual({
        ...sent,
        namespace: 'test-service',
        tenantId: tenantId.toString(),
      });
    });

    it('fails for send of unknown event', async () => {
      const service = new EventServiceImpl(
        true,
        logger,
        directoryMock,
        tokenProviderMock,
        adspId`urn:ads:platform:test-service`,
        []
      );

      await expect(service.sendOrThrow(event())).rejects.toThrow(
        /Event test-service:test-event is not recognized; only registered events can be sent./
      );
      expect(axiosMock.post).not.toHaveBeenCalled();
    });

    it('raises send error instead of swallowing it', async () => {
      const service = definedService();
      const sendError = new Error('oh noes!');
      axiosMock.post.mockRejectedValue(sendError);

      await expect(service.sendOrThrow(event())).rejects.toThrow(sendError);
      expect(axiosMock.post).toHaveBeenCalledTimes(1);
    });

    it('preserves the upstream response status so a 503 stays a 503', async () => {
      const service = definedService();
      axiosMock.isAxiosError.mockReturnValue(true);
      axiosMock.post.mockRejectedValue(
        new AxiosError('Service Unavailable', '503', null, null, {
          status: 503,
          data: { errorMessage: 'Service must be connected before events can be sent.' },
        } as unknown as AxiosResponse)
      );

      await expect(service.sendOrThrow(event())).rejects.toMatchObject({
        response: { status: 503 },
      });
    });

    it('logs the failure the same way send does', async () => {
      const service = definedService();
      axiosMock.post.mockRejectedValue(new Error('oh noes!'));

      await expect(service.sendOrThrow(event())).rejects.toThrow();
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('Error encountered on sending of event test-service:test-event.'),
        expect.anything()
      );
    });
  });
});
