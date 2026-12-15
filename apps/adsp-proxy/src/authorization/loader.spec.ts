import type { ApplicationRegistration } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { ConfigurationLoader, createConfigurationLoader } from './loader';
import type { CatalogueRead, RegistryRead } from './sources';

const TENANT_ID = 'urn:ads:platform:tenant-service:v2:/tenants/t1';
const POLL_MS = 5000;
const MAX_AGE_MS = 300000;

const registration = (): ApplicationRegistration => ({
  registeringTenantId: TENANT_ID,
  tenantScope: { type: 'selected', tenantIds: [TENANT_ID] },
  clientId: 'forms-app',
  enabled: true,
  roles: { clerk: ['forms.read'] },
});

const R = (revision: number): RegistryRead => ({
  changed: true,
  etag: `W/"${revision}"`,
  body: { revision, registrations: [registration()] },
});
const C = (revision: number, lastUpdated = '2026-12-14T10:00:00.000Z'): CatalogueRead => ({
  revision,
  lastUpdated,
  catalogue: formCatalogue(),
});
const UNCHANGED: RegistryRead = { changed: false };

describe('createConfigurationLoader', () => {
  let now: number;
  let registryRead: jest.Mock<Promise<RegistryRead>, [string | undefined]>;
  let catalogueRead: jest.Mock<Promise<CatalogueRead>, []>;
  let tenantRead: jest.Mock;
  let logger: { info: jest.Mock; warn: jest.Mock };
  let loader: ConfigurationLoader;

  const messages = (mock: jest.Mock): string[] => mock.mock.calls.map(([message]) => String(message));

  beforeEach(() => {
    now = 0;
    registryRead = jest.fn<Promise<RegistryRead>, [string | undefined]>(async () => R(1));
    catalogueRead = jest.fn<Promise<CatalogueRead>, []>(async () => C(1));
    tenantRead = jest.fn(async () => [{ id: TENANT_ID, realm: 'Demo-Realm' }]);
    logger = { info: jest.fn(), warn: jest.fn() };
    loader = createConfigurationLoader({
      registrySource: { read: registryRead },
      catalogueSource: { read: catalogueRead },
      tenantSource: { read: tenantRead },
      logger,
      pollMs: POLL_MS,
      maxAgeMs: MAX_AGE_MS,
      now: () => now,
    });
  });

  afterEach(() => {
    loader.stop();
    jest.useRealTimers();
  });

  it('is not loaded and has no snapshot before the first refresh', () => {
    expect(loader.isLoaded()).toBe(false);
    expect(loader.current()).toBeUndefined();
  });

  it('loads both parts', async () => {
    await loader.refresh();

    expect(loader.isLoaded()).toBe(true);
    const snapshot = loader.current();
    expect(snapshot.registryRevision).toBe(1);
    expect(snapshot.catalogueRevision).toBe(1);
    expect(snapshot.registrations).toEqual([registration()]);
    expect(snapshot.catalogue).toEqual(formCatalogue());
  });

  it('keeps realm names as they are', async () => {
    await loader.refresh();

    expect(loader.current().tenantIdsByRealm.get('Demo-Realm')).toBe(TENANT_ID);
    expect(loader.current().tenantIdsByRealm.get('demo-realm')).toBeUndefined();
  });

  it('sends the last etag and keeps the registry part on a 304', async () => {
    await loader.refresh();
    registryRead.mockResolvedValueOnce(UNCHANGED);
    await loader.refresh();

    expect(registryRead).toHaveBeenNthCalledWith(1, undefined);
    expect(registryRead).toHaveBeenNthCalledWith(2, 'W/"1"');
    expect(tenantRead).toHaveBeenCalledTimes(1);
    expect(loader.current().registryRevision).toBe(1);
  });

  it('reads tenants again when the registry changes', async () => {
    await loader.refresh();
    registryRead.mockResolvedValueOnce(R(2));
    await loader.refresh();

    expect(tenantRead).toHaveBeenCalledTimes(2);
    expect(loader.current().registryRevision).toBe(2);
  });

  it('keeps the last registry part when the tenant list fails', async () => {
    await loader.refresh();
    registryRead.mockResolvedValueOnce(R(2));
    tenantRead.mockRejectedValueOnce(new Error('tenant service unavailable'));
    await loader.refresh();

    expect(loader.current().registryRevision).toBe(1);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('keeps the last good snapshot when the registry is invalid', async () => {
    await loader.refresh();
    registryRead.mockResolvedValueOnce({
      changed: true,
      etag: 'W/"2"',
      body: { revision: 2, registrations: [{ clientId: 'x' }] },
    });
    await loader.refresh();

    expect(loader.current().registryRevision).toBe(1);
    expect(messages(logger.warn).some((message) => message.includes('registry'))).toBe(true);
  });

  it('keeps the last good catalogue when the catalogue is invalid', async () => {
    await loader.refresh();
    const invalid = formCatalogue();
    invalid.permissions[0].endpoints.push({ method: 'GET', path: 'files' });
    catalogueRead.mockResolvedValueOnce({ revision: 2, lastUpdated: '2026-12-14T11:00:00.000Z', catalogue: invalid });
    await loader.refresh();

    expect(loader.current().catalogueRevision).toBe(1);
    expect(messages(logger.warn).some((message) => message.includes('catalogue'))).toBe(true);
  });

  it('reloads the catalogue when the active revision changes in place', async () => {
    await loader.refresh();
    const changed = formCatalogue();
    changed.permissions = changed.permissions.slice(1);
    catalogueRead.mockResolvedValueOnce({ revision: 1, lastUpdated: '2026-12-14T11:00:00.000Z', catalogue: changed });
    await loader.refresh();

    expect(loader.current().catalogue).toEqual(changed);
  });

  it('loads no active catalogue revision as an empty catalogue', async () => {
    catalogueRead.mockResolvedValueOnce({ revision: null, lastUpdated: null, catalogue: undefined });
    await loader.refresh();

    expect(loader.isLoaded()).toBe(true);
    expect(loader.current().catalogueRevision).toBeNull();
    expect(loader.current().catalogue).toEqual({ groups: [], permissions: [] });
    expect(messages(logger.warn).some((message) => message.includes('no active'))).toBe(true);
  });

  it('keeps the last good snapshot when a fetch fails', async () => {
    await loader.refresh();
    registryRead.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

    await expect(loader.refresh()).resolves.toBeUndefined();
    expect(loader.current().registryRevision).toBe(1);
  });

  it('is not loaded until both parts load', async () => {
    catalogueRead.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    await loader.refresh();

    expect(loader.isLoaded()).toBe(false);
    expect(loader.current()).toBeUndefined();

    await loader.refresh();

    expect(loader.isLoaded()).toBe(true);
  });

  it('keeps a snapshot a caller already read', async () => {
    await loader.refresh();
    const before = loader.current();
    registryRead.mockResolvedValueOnce(R(2));
    await loader.refresh();
    const after = loader.current();

    expect(before.registryRevision).toBe(1);
    expect(after.registryRevision).toBe(2);
    expect(before).not.toBe(after);
  });

  it('goes stale when a part is not confirmed within maxAgeMs', async () => {
    await loader.refresh();
    registryRead.mockRejectedValue(new Error('connect ECONNREFUSED'));
    now = 200000;
    await loader.refresh();
    now = MAX_AGE_MS + 1;
    await loader.refresh();

    expect(loader.current()).toBeUndefined();
    expect(loader.isLoaded()).toBe(true);
    expect(messages(logger.warn).some((message) => message.includes('stale'))).toBe(true);
  });

  it('invalid data does not reset the staleness clock', async () => {
    await loader.refresh();
    registryRead.mockResolvedValue({ changed: true, etag: 'W/"2"', body: { revision: 2, registrations: [{}] } });
    now = MAX_AGE_MS + 1;
    await loader.refresh();

    expect(loader.current()).toBeUndefined();
  });

  it('a 304 and an unchanged catalogue revision reset the clock', async () => {
    await loader.refresh();
    registryRead.mockResolvedValue(UNCHANGED);
    now = 200000;
    await loader.refresh();
    now = MAX_AGE_MS + 1;
    await loader.refresh();

    expect(loader.current()).toBeDefined();
  });

  it('logs when the snapshot is no longer stale', async () => {
    await loader.refresh();
    registryRead.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    now = MAX_AGE_MS + 1;
    await loader.refresh();
    expect(loader.current()).toBeUndefined();

    await loader.refresh();

    expect(loader.current()).toBeDefined();
    expect(messages(logger.info).some((message) => message.includes('no longer stale'))).toBe(true);
  });

  it('logs a repeated failure once', async () => {
    registryRead.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await loader.refresh();
    await loader.refresh();
    await loader.refresh();

    expect(messages(logger.warn).filter((message) => message.includes('ECONNREFUSED'))).toHaveLength(1);
  });

  it('skips a tick while a refresh runs', async () => {
    jest.useFakeTimers();
    let finish: (read: RegistryRead) => void;
    registryRead.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));

    loader.start();
    await jest.advanceTimersByTimeAsync(3 * POLL_MS);

    expect(registryRead).toHaveBeenCalledTimes(1);

    finish(R(1));
    await jest.advanceTimersByTimeAsync(POLL_MS);

    expect(registryRead).toHaveBeenCalledTimes(2);
  });

  it('stop ends polling', async () => {
    jest.useFakeTimers();
    loader.start();
    loader.stop();
    await jest.advanceTimersByTimeAsync(3 * POLL_MS);

    expect(registryRead).toHaveBeenCalledTimes(1);
  });
});
