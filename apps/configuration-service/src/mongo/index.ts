import { ValidationService } from '@core-services/core-common';
import { connect, connection, ConnectionStates } from 'mongoose';
import { Logger } from 'winston';
import { Repositories } from '../configuration';
import { MongoConfigurationRepository } from './repository';

interface MongoRepositoryProps {
  MONGO_URI: string;
  MONGO_DB: string;
  MONGO_USER: string;
  MONGO_PASSWORD: string;
  MONGO_TLS: boolean;
  logger: Logger;
  validationService: ValidationService;
}

export const createRepositories = async ({
  MONGO_URI,
  MONGO_DB,
  MONGO_USER,
  MONGO_PASSWORD,
  MONGO_TLS,
  logger,
  validationService,
}: MongoRepositoryProps): Promise<Repositories> => {
  const mongoConnectionString = `${MONGO_URI}/${MONGO_DB}?retryWrites=false&compressors=zlib&ssl=${MONGO_TLS}`;
  await connect(mongoConnectionString, {
    user: MONGO_USER,
    pass: MONGO_PASSWORD,
    autoIndex: true,
  });
  logger.info(`Connected to MongoDB at: ${mongoConnectionString}`);

  const configurationRepository = new MongoConfigurationRepository(logger, validationService);

  return {
    configuration: configurationRepository,
    isConnected: () => connection.readyState === ConnectionStates.connected,
  };
};
