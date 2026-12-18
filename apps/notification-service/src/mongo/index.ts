import { connect, connection, ConnectionStates } from 'mongoose';
import { Logger } from 'winston';
import { Repositories } from '../notification';
import { BotRepository } from '../provider';
import { MongoBotRepository } from './bot';
import { MongoSubscriptionRepository } from './subscription';

interface MongoRepositoryProps {
  logger: Logger;
  MONGO_URI: string;
  MONGO_DB: string;
  MONGO_USER: string;
  MONGO_PASSWORD: string;
  MONGO_TLS: boolean;
}

export const createRepositories = async ({
  logger,
  MONGO_URI,
  MONGO_DB,
  MONGO_USER,
  MONGO_PASSWORD,
  MONGO_TLS,
}: MongoRepositoryProps): Promise<Repositories & { botRepository: BotRepository }> => {
  const mongoConnectionString = `${MONGO_URI}/${MONGO_DB}?retryWrites=false&ssl=${MONGO_TLS}`;
  await connect(mongoConnectionString, {
    user: MONGO_USER,
    pass: MONGO_PASSWORD,
    autoIndex: true,
  });
  logger.info(`Connected to MongoDB at: ${mongoConnectionString}`);

  return {
    subscriptionRepository: new MongoSubscriptionRepository(logger),
    botRepository: new MongoBotRepository(logger),
    isConnected: () => connection.readyState === ConnectionStates.connected,
  };
};
