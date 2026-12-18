import { ConfigurationService } from '@abgov/adsp-service-sdk';
import { connect, connection, ConnectionStates } from 'mongoose';
import { Logger } from 'winston';
import { Repositories } from '../form';
import { NotificationService } from '../notification';
import { ConfigurationFormDefinitionRepository } from './definition';
import { MongoFormRepository } from './form';
import { MongoFormSubmissionRepository } from './formSubmission';
import { MongoFormRegistrationRepository } from './registration';
import { MongoSharePointPushRepository } from './sharepointPush';

interface MongoRepositoryProps {
  MONGO_URI: string;
  MONGO_DB: string;
  MONGO_USER: string;
  MONGO_PASSWORD: string;
  MONGO_TLS: boolean;
  logger: Logger;
  configurationService: ConfigurationService;
  notificationService: NotificationService;
}

export const closeRepositories = async (): Promise<void> => {
  await connection.close();
};

export const createRepositories = async ({
  MONGO_URI,
  MONGO_DB,
  MONGO_USER,
  MONGO_PASSWORD,
  MONGO_TLS,
  logger,
  configurationService,
  notificationService,
}: MongoRepositoryProps): Promise<Repositories> => {
  const mongoConnectionString = `${MONGO_URI}/${MONGO_DB}?retryWrites=false&ssl=${MONGO_TLS}`;
  await connect(mongoConnectionString, {
    user: MONGO_USER,
    pass: MONGO_PASSWORD,
    autoIndex: true,
  });
  logger.info(`Connected to MongoDB at: ${mongoConnectionString}`);

  const definitionRepository = new ConfigurationFormDefinitionRepository(logger, configurationService);
  const formRepository = new MongoFormRepository(logger, definitionRepository, notificationService);
  const formSubmissionRepository = new MongoFormSubmissionRepository(logger, definitionRepository, formRepository);

  return {
    formRepository,
    outstandingDraftRepository: formRepository,
    formSubmissionRepository,
    submissionCountRepository: formRepository,
    formRegistrationRepository: new MongoFormRegistrationRepository(logger),
    sharepointPushRepository: new MongoSharePointPushRepository(logger),
    isConnected: () => connection.readyState === ConnectionStates.connected,
  };
};
