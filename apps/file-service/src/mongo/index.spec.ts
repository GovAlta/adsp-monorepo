import { adspId } from '@abgov/adsp-service-sdk';
import { connect, connection, ConnectionStates } from 'mongoose';
import { Logger } from 'winston';
import { createRepositories } from '.';
import { MongoFileRepository } from './file';

jest.mock('mongoose', () => ({
  ...jest.requireActual('mongoose'),
  connect: jest.fn(),
  connection: { readyState: 0, close: jest.fn() },
}));
jest.mock('file-type', () => ({ fileTypeFromBuffer: jest.fn() }));
jest.mock('./file');

describe('createRepositories', () => {
  const connectMock = connect as jest.Mock;
  const connectionMock = connection as unknown as { readyState: ConnectionStates; close: jest.Mock };
  const logger = { info: jest.fn(), error: jest.fn() } as unknown as Logger;
  const props = {
    MONGO_URI: 'mongodb://mongo:27017',
    MONGO_DB: 'test',
    MONGO_USER: 'test-user',
    MONGO_PASSWORD: 'test-password',
    MONGO_TLS: false,
    logger,
    serviceId: adspId`urn:ads:platform:file-service`,
    tokenProvider: {} as never,
    configurationService: {} as never,
    storageProvider: {} as never,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    connectMock.mockResolvedValue(undefined);
    connectionMock.readyState = ConnectionStates.disconnected;
  });

  it('connects with the configured database and credentials', async () => {
    await createRepositories(props);

    expect(connectMock).toHaveBeenCalledWith('mongodb://mongo:27017/test?retryWrites=false&ssl=false', {
      user: 'test-user',
      pass: 'test-password',
      autoIndex: true,
    });
  });

  it('returns the repositories', async () => {
    const repositories = await createRepositories(props);

    expect(repositories.fileRepository).toBeInstanceOf(MongoFileRepository);
    expect(repositories.storedFileRepository).toBeInstanceOf(MongoFileRepository);
  });

  it('rejects when the connection fails', async () => {
    connectMock.mockRejectedValue(new Error('connection refused'));

    await expect(createRepositories(props)).rejects.toThrow('connection refused');
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('reports whether the database is connected', async () => {
    const { isConnected } = await createRepositories(props);
    expect(isConnected()).toBe(false);

    connectionMock.readyState = ConnectionStates.connected;
    expect(isConnected()).toBe(true);
  });
});
