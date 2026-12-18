import { connect, connection, ConnectionStates } from 'mongoose';
import { Logger } from 'winston';
import { Repositories as TenantRepositories } from '../tenant';
import { MongoTenantRepository } from './tenant';

export const disconnect = async (logger: Logger): Promise<void> => {
  logger.info('MongoDB disconnected...');
  await connection.close();
};

interface MongoRepositoryProps {
  logger: Logger;
  MONGO_URI: string;
  MONGO_DB: string;
  MONGO_USER: string;
  MONGO_PASSWORD: string;
  MONGO_TLS: boolean;
}

type Repositories = TenantRepositories;

export const createRepositories = async ({
  logger,
  MONGO_URI,
  MONGO_DB,
  MONGO_USER,
  MONGO_PASSWORD,
  MONGO_TLS,
}: MongoRepositoryProps): Promise<Repositories> => {
  const mongoConnectionString = `${MONGO_URI}/${MONGO_DB}?retryWrites=false&ssl=${MONGO_TLS}`;
  await connect(mongoConnectionString, {
    user: MONGO_USER,
    pass: MONGO_PASSWORD,
    autoIndex: true,
  });
  logger.info(`Connected to MongoDB at: ${mongoConnectionString}`);

  return {
    tenantRepository: new MongoTenantRepository(logger),
    isConnected: () => connection.readyState === ConnectionStates.connected,
  };
};
