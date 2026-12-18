import { adspId } from '@abgov/adsp-service-sdk';
import { disconnect, connection } from 'mongoose';
import { Logger } from 'winston';
import { DirectoryEntity } from '../directory';
import { createRepositories } from './index';
import { MongoDirectoryRepository } from './repository';

describe('MongoDirectoryRepository', () => {
  const logger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const urn = adspId`urn:ads:platform:test-service:v1:/resources/1`;
  const tag = { tenantId, label: 'Test tag', value: 'test-tag' };
  const resource = { tenantId, urn, name: 'Resource 1', description: 'First' };
  const service = { _id: undefined, service: 'file-service', host: 'https://file-service' };

  let repository: MongoDirectoryRepository;
  let isConnected: () => boolean;

  beforeAll(async () => {
    const repositories = await createRepositories({
      MONGO_URI: process.env.MONGO_URL.replace(/\/$/, ''),
      MONGO_DB: 'directory-repository-spec',
      MONGO_USER: '',
      MONGO_PASSWORD: '',
      MONGO_TLS: false,
      logger,
    });
    repository = repositories.directoryRepository as MongoDirectoryRepository;
    isConnected = repositories.isConnected;
  });

  afterEach(async () => {
    await Promise.all(Object.values(connection.collections).map((collection) => collection.deleteMany({})));
  });

  afterAll(async () => {
    await disconnect();
  });

  const save = (name: string, services = [service]) =>
    repository.save(new DirectoryEntity(repository, { name, services } as never));

  it('reports the connection state', () => {
    expect(isConnected()).toBe(true);
  });

  it('saves and gets a directory by name', async () => {
    await save('platform');

    for (const found of [await repository.get('platform'), await repository.getDirectories('platform')]) {
      expect(found).toMatchObject({
        name: 'platform',
        services: [{ service: 'file-service', host: 'https://file-service' }],
      });
    }
  });

  it('returns null for a directory that does not exist', async () => {
    await expect(repository.get('missing')).resolves.toBeNull();
    await expect(repository.getDirectories('missing')).resolves.toBeNull();
  });

  it('pages directories that match the criteria', async () => {
    await save('platform');
    await save('platform-two');
    await save('other');

    const criteria = { name: { $regex: 'platform', $options: 'i' as const } };
    const first = await repository.find(1, undefined, criteria);
    expect(first.results).toHaveLength(1);
    expect(first.page.size).toBe(1);

    const second = await repository.find(10, first.page.next, criteria);
    expect([...first.results, ...second.results].map(({ name }) => name).sort()).toEqual(['platform', 'platform-two']);
  });

  it('reports an update as true only when the directory existed, and drops repeated services', async () => {
    const directory = { name: 'platform', services: [service, { ...service, host: 'https://ignored' }] } as never;

    await expect(repository.update(directory)).resolves.toBe(false);
    await expect(repository.update(directory)).resolves.toBe(true);

    const { services } = await repository.get('platform');
    expect(services.map(({ host }) => host)).toEqual(['https://file-service']);
  });

  it('checks existence by name', async () => {
    await save('platform');

    await expect(repository.exists('platform')).resolves.toBe(true);
    await expect(repository.exists('missing')).resolves.toBe(false);
  });

  it('deletes a directory', async () => {
    const saved = await save('platform');

    await expect(repository.delete(saved)).resolves.toBe(true);
    await expect(repository.get('platform')).resolves.toBeNull();
  });

  it('returns false when the directory to delete does not exist', async () => {
    const saved = await save('platform');
    await repository.delete(saved);

    await expect(repository.delete(saved)).resolves.toBe(false);
  });

  it('applies a tag once and finds the resource and tag through each other', async () => {
    await expect(repository.applyTag(tag, resource)).resolves.toMatchObject({ tagged: true, isNewResource: true });
    await expect(repository.applyTag(tag, resource)).resolves.toMatchObject({ tagged: false, isNewResource: false });

    const tags = await repository.getTags(10, undefined, { tenantIdEquals: tenantId, resourceUrnEquals: urn });
    expect(tags.results).toEqual([expect.objectContaining({ label: 'Test tag', value: 'test-tag' })]);

    const byValue = await repository.getTags(10, undefined, { tenantIdEquals: tenantId, valueEquals: 'test-tag' });
    expect(byValue.results).toHaveLength(1);

    const tagged = await repository.getTaggedResources(tenantId, 'test-tag', 10, undefined, { urnEquals: urn });
    expect(tagged.results.map((result) => result.urn.toString())).toEqual([urn.toString()]);
  });

  it('updates a resource and finds it by type', async () => {
    await repository.applyTag(tag, resource);

    await expect(repository.saveResource({ ...resource, type: 'form' })).resolves.toMatchObject({ type: 'form' });
    const found = await repository.getResources(10, undefined, {
      tenantIdEquals: tenantId,
      urnEquals: urn,
      typeEquals: 'form',
    });
    expect(found.results).toHaveLength(1);
  });

  it('removes a tag from a resource once', async () => {
    await repository.applyTag(tag, resource);

    await expect(repository.removeTag(tag, resource)).resolves.toMatchObject({ untagged: true });
    await expect(repository.removeTag(tag, resource)).resolves.toMatchObject({ untagged: false });
  });

  it('deletes a tag and a resource once', async () => {
    await repository.applyTag(tag, resource);

    await expect(repository.deleteTag(tag)).resolves.toBe(true);
    await expect(repository.deleteTag(tag)).resolves.toBe(false);
    await expect(repository.deleteResource(resource)).resolves.toBe(true);
    await expect(repository.deleteResource(resource)).resolves.toBe(false);
  });
});
