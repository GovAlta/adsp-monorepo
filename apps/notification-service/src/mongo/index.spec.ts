import { connect, connection, ConnectionStates } from 'mongoose';
import { Logger } from 'winston';
import { createRepositories } from '.';
import { MongoBotRepository } from './bot';
import { MongoSubscriptionRepository } from './subscription';

jest.mock('mongoose', () => ({
  ...jest.requireActual('mongoose'),
  connect: jest.fn(),
  connection: { readyState: 0, close: jest.fn() },
}));
jest.mock('./bot');
jest.mock('./subscription');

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

    expect(repositories.subscriptionRepository).toBeInstanceOf(MongoSubscriptionRepository);
    expect(repositories.botRepository).toBeInstanceOf(MongoBotRepository);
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
