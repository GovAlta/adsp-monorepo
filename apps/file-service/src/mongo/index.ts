import { AdspId, ConfigurationService, TokenProvider } from '@abgov/adsp-service-sdk';
import { connect, connection, ConnectionStates } from 'mongoose';
import { Logger } from 'winston';
import { FileStorageProvider, Repositories, StoredFileRepository } from '../file';
import { MongoFileRepository } from './file';
import { ConfigurationFileTypeRepository } from './type';

interface MongoRepositories extends Repositories {
  storedFileRepository: StoredFileRepository;
}

interface MongoRepositoryProps {
  MONGO_URI: string;
  MONGO_DB: string;
  MONGO_USER: string;
  MONGO_PASSWORD: string;
  MONGO_TLS: boolean;
  serviceId: AdspId;
  logger: Logger;
  tokenProvider: TokenProvider;
  configurationService: ConfigurationService;
  storageProvider: FileStorageProvider;
}

export const createRepositories = async ({
  MONGO_URI,
  MONGO_DB,
  MONGO_USER,
  MONGO_PASSWORD,
  MONGO_TLS,
  serviceId,
  logger,
  tokenProvider,
  configurationService,
  storageProvider,
}: MongoRepositoryProps): Promise<MongoRepositories> => {
  const mongoConnectionString = `${MONGO_URI}/${MONGO_DB}?retryWrites=false&ssl=${MONGO_TLS}`;
  await connect(mongoConnectionString, {
    user: MONGO_USER,
    pass: MONGO_PASSWORD,
    autoIndex: true,
  });
  logger.info(`Connected to MongoDB at: ${mongoConnectionString}`);

  const typeRepository = new ConfigurationFileTypeRepository(serviceId, tokenProvider, configurationService);
  const fileRepository = new MongoFileRepository(logger, storageProvider, typeRepository);

  return {
    fileRepository,
    storedFileRepository: fileRepository,
    isConnected: () => connection.readyState === ConnectionStates.connected,
  };
};
