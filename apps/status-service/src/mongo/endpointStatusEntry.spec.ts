import { connect, connection, model } from 'mongoose';
import { Logger } from 'winston';
import { EndpointStatusEntry } from '../app';
import { EndpointStatusEntryEntity } from '../app/model/endpointStatusEntry';
import MongoEndpointStatusEntryRepository from './endpointStatusEntry';

describe('MongoEndpointStatusEntryRepository', () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const logger = { info: jest.fn(), error: jest.fn() } as unknown as Logger;
  const url = 'https://app.example.com';

  let repo: MongoEndpointStatusEntryRepository;

  beforeAll(async () => {
    await connect(process.env.MONGO_URL);
    repo = new MongoEndpointStatusEntryRepository(logger);
  });

  beforeEach(async () => {
    await model('EndpointStatusEntry').deleteMany({});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await connection.close();
  });

  const save = (overrides: Partial<EndpointStatusEntry> = {}) =>
    repo.save(
      new EndpointStatusEntryEntity(repo, {
        ok: true,
        url,
        timestamp: Date.now(),
        responseTime: 120,
        status: '200',
        applicationId: 'app-1',
        tenantId: 'tenant-1',
        ...overrides,
      } as EndpointStatusEntry),
    );

  it('returns the saved entry', async () => {
    const saved = await save({ ok: false, status: '503' });

    expect(saved).toBeInstanceOf(EndpointStatusEntryEntity);
    expect(saved).toMatchObject({ ok: false, status: '503', url, applicationId: 'app-1', tenantId: 'tenant-1' });
  });

  it('finds the newest entries of one application first, up to the limit', async () => {
    const now = Date.now();
    await save({ timestamp: now - 2 * MINUTE, status: '201' });
    await save({ timestamp: now, status: '203' });
    await save({ timestamp: now - MINUTE, status: '202' });
    await save({ applicationId: 'app-2' });
    await save({ tenantId: 'tenant-2' });

    const entries = await repo.findRecentByUrlAndApplicationId(url, 'app-1', 'tenant-1', 2);

    expect(entries.map(({ status }) => status)).toEqual(['203', '202']);
  });

  it('finds only the tenant entries inside the time window', async () => {
    const now = Date.now();
    await save({ timestamp: now - 5 * MINUTE, status: '201' });
    await save({ timestamp: now - 40 * MINUTE, status: '202' });
    await save({ tenantId: 'tenant-2' });

    expect((await repo.findRecent('tenant-1')).map(({ status }) => status)).toEqual(['201']);
    expect(await repo.findRecent('tenant-1', 60)).toHaveLength(2);
  });

  it('deletes the entries of one application and returns the count', async () => {
    await save();
    await save();
    await save({ applicationId: 'app-2' });

    expect(await repo.deleteAll('app-1', 'tenant-1')).toBe(2);
    expect(await repo.findRecent('tenant-1')).toHaveLength(1);
  });

  it('deletes entries older than 48 hours', async () => {
    await save({ timestamp: Date.now() - 49 * HOUR });
    await save({ timestamp: Date.now() - 47 * HOUR });

    expect(await repo.deleteOldUrlStatus()).toBe(true);
    expect(await model('EndpointStatusEntry').countDocuments({})).toBe(1);
  });

  it('returns false when deleting old entries fails', async () => {
    jest.spyOn(repo.model, 'deleteMany').mockRejectedValue(new Error('delete failed') as never);

    expect(await repo.deleteOldUrlStatus()).toBe(false);
  });

  it('uses the default limit and options when none are given', async () => {
    await save();

    expect(await repo.findRecentByUrlAndApplicationId(url, 'app-1', 'tenant-1')).toHaveLength(1);
  });

  it('logs an error only when building an index fails', () => {
    (logger.error as jest.Mock).mockClear();

    repo.model.emit('index', undefined);
    expect(logger.error).not.toHaveBeenCalled();

    repo.model.emit('index', new Error('index failed'));
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('index failed'));
  });

  it('does not implement get or delete of a single entry', async () => {
    await expect(repo.get('id')).rejects.toThrow('not implemented');
    await expect(repo.delete(null)).rejects.toThrow('not implemented');
  });
});
