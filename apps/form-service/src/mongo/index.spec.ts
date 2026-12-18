import { connect, connection, ConnectionStates } from 'mongoose';
import { Logger } from 'winston';
import { closeRepositories, createRepositories } from '.';
import { MongoFormRepository } from './form';
import { MongoFormSubmissionRepository } from './formSubmission';
import { MongoFormRegistrationRepository } from './registration';
import { MongoSharePointPushRepository } from './sharepointPush';

jest.mock('mongoose', () => ({
  ...jest.requireActual('mongoose'),
  connect: jest.fn(),
  connection: { readyState: 0, close: jest.fn() },
}));
jest.mock('./form');
jest.mock('./formSubmission');
jest.mock('./registration');
jest.mock('./sharepointPush');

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
    configurationService: {} as never,
    notificationService: {} as never,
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

    expect(repositories.formRepository).toBeInstanceOf(MongoFormRepository);
    expect(repositories.outstandingDraftRepository).toBeInstanceOf(MongoFormRepository);
    expect(repositories.submissionCountRepository).toBeInstanceOf(MongoFormRepository);
    expect(repositories.formSubmissionRepository).toBeInstanceOf(MongoFormSubmissionRepository);
    expect(repositories.formRegistrationRepository).toBeInstanceOf(MongoFormRegistrationRepository);
    expect(repositories.sharepointPushRepository).toBeInstanceOf(MongoSharePointPushRepository);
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

  it('closes the connection', async () => {
    await closeRepositories();

    expect(connectionMock.close).toHaveBeenCalledTimes(1);
  });
});
