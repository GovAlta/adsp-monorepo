import { Channels } from 'botbuilder';
import { connect, connection, model } from 'mongoose';
import { Logger } from 'winston';
import { ConversationIdentity, ConversationRecord } from '../provider';
import { MongoBotRepository } from './bot';

describe('MongoBotRepository', () => {
  const logger = { info: jest.fn(), error: jest.fn() } as unknown as Logger;
  const identity: ConversationIdentity = {
    channelId: Channels.Slack,
    tenantId: 'workspace-1',
    conversationId: 'conversation-1',
  };
  const record: ConversationRecord = {
    ...identity,
    name: 'general',
    serviceUrl: 'https://slack.example.com',
    botId: 'bot-1',
    botName: 'ADSP bot',
  };

  let repo: MongoBotRepository;

  beforeAll(async () => {
    await connect(process.env.MONGO_URL);
    repo = new MongoBotRepository(logger);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    await model('bot').deleteMany({});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await connection.close();
  });

  it('creates a record and returns it', async () => {
    expect(await repo.save(record)).toEqual(record);
    expect(await repo.get(identity)).toEqual(record);
  });

  it('returns the updated values when saving an existing record', async () => {
    await repo.save(record);

    expect(await repo.save({ ...record, name: 'renamed' })).toEqual({ ...record, name: 'renamed' });
    expect(await model('bot').countDocuments({})).toBe(1);
  });

  it('returns null for an unknown conversation', async () => {
    await repo.save(record);

    expect(await repo.get({ ...identity, conversationId: 'other' })).toBeNull();
  });

  it('deletes only the matching record', async () => {
    const other = { ...record, conversationId: 'conversation-2' };
    await repo.save(record);
    await repo.save(other);

    expect(await repo.delete(identity)).toBe(true);
    expect(await repo.delete(identity)).toBe(false);
    expect(await repo.get(other)).toEqual(other);
  });

  it('logs and rethrows when the save fails', async () => {
    jest.spyOn(model('bot'), 'findOneAndUpdate').mockRejectedValue(new Error('write failed') as never);

    await expect(repo.save(record)).rejects.toThrow('write failed');
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('write failed'));
  });
});
