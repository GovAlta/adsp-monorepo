import { ConfigurationClient, ConflictError } from '@core-services/core-common';
import { ApplicationRegistration, emptyCatalogue } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { createActiveCatalogueReader, createRegistrationStore } from './store';

type Document = { namespace: string; name: string };
const documentOf = (client: unknown): string => {
  const { namespace, name } = client as Document;
  return `${namespace}:${name}`;
};

describe('createRegistrationStore', () => {
  const directory = { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() };
  const tokenProvider = { getAccessToken: jest.fn() };
  const acme = 'urn:ads:platform:tenant-service:v2:/tenants/acme';
  const beta = 'urn:ads:platform:tenant-service:v2:/tenants/beta';
  const registration = (registeringTenantId: string, overrides: Partial<ApplicationRegistration> = {}) => ({
    registeringTenantId,
    tenantScope: { type: 'selected' as const, tenantIds: [registeringTenantId] },
    clientId: 'intake-app',
    enabled: false,
    roles: { reviewer: ['form.read'] },
    ...overrides,
  });
  const documentWith = (revision: number, registrations: ApplicationRegistration[]) => ({
    latest: { revision, configuration: { registrations } },
  });
  const store = () => createRegistrationStore(directory, tokenProvider);

  afterEach(() => jest.restoreAllMocks());

  it('reads the core document platform:application-registry and lists one registering tenant', async () => {
    let read: string;
    jest.spyOn(ConfigurationClient.prototype, 'getCoreDocument').mockImplementationOnce(async function (this: unknown) {
      read = documentOf(this);
      return documentWith(3, [registration(acme), registration(beta)]) as never;
    });

    const result = await store().list(acme);

    expect(read).toBe('platform:application-registry');
    expect(result).toEqual([registration(acme)]);
  });

  it('reads the whole registry with its revision', async () => {
    jest
      .spyOn(ConfigurationClient.prototype, 'getCoreDocument')
      .mockResolvedValueOnce(documentWith(7, [registration(acme), registration(beta)]) as never);

    await expect(store().registry()).resolves.toEqual({
      revision: 7,
      registrations: [registration(acme), registration(beta)],
    });
  });

  it('gives revision null and no registrations when there is no document', async () => {
    jest.spyOn(ConfigurationClient.prototype, 'getCoreDocument').mockResolvedValueOnce({});

    await expect(store().registry()).resolves.toEqual({ revision: null, registrations: [] });
  });

  it('lists nothing when the registry has no document', async () => {
    jest.spyOn(ConfigurationClient.prototype, 'getCoreDocument').mockResolvedValueOnce({});

    await expect(store().list(acme)).resolves.toEqual([]);
  });

  it('writes revision 0 with expectedRevision null and makes it active when there is no document', async () => {
    jest.spyOn(ConfigurationClient.prototype, 'getCoreDocument').mockResolvedValueOnce({});
    const create = jest.spyOn(ConfigurationClient.prototype, 'createCoreRevision').mockResolvedValueOnce(undefined);

    await store().change(acme, 'intake-app', () => registration(acme));

    expect(create).toHaveBeenCalledWith({
      configuration: { registrations: [registration(acme)] },
      expectedRevision: null,
      expectedLastUpdated: null,
      setActive: true,
    });
  });

  it('replaces only the registration of that tenant and client', async () => {
    jest
      .spyOn(ConfigurationClient.prototype, 'getCoreDocument')
      .mockResolvedValueOnce(documentWith(4, [registration(beta), registration(acme)]) as never);
    const create = jest.spyOn(ConfigurationClient.prototype, 'createCoreRevision').mockResolvedValueOnce(undefined);
    const changed = registration(acme, { enabled: true });

    const result = await store().change(acme, 'intake-app', () => changed);

    expect(result).toEqual(changed);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ configuration: { registrations: [registration(beta), changed] }, expectedRevision: 4 }),
    );
  });

  it('passes every registration of the snapshot to apply', async () => {
    jest
      .spyOn(ConfigurationClient.prototype, 'getCoreDocument')
      .mockResolvedValueOnce(documentWith(4, [registration(beta), registration(acme)]) as never);
    jest.spyOn(ConfigurationClient.prototype, 'createCoreRevision').mockResolvedValueOnce(undefined);
    const apply = jest.fn((current: ApplicationRegistration) => current);

    await store().change(acme, 'intake-app', apply);

    expect(apply).toHaveBeenCalledWith(registration(acme), [registration(beta), registration(acme)]);
  });

  it('deletes the registration when apply returns null', async () => {
    jest
      .spyOn(ConfigurationClient.prototype, 'getCoreDocument')
      .mockResolvedValueOnce(documentWith(4, [registration(beta), registration(acme)]) as never);
    const create = jest.spyOn(ConfigurationClient.prototype, 'createCoreRevision').mockResolvedValueOnce(undefined);

    await expect(store().change(acme, 'intake-app', () => null)).resolves.toBeNull();

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ configuration: { registrations: [registration(beta)] } }),
    );
  });

  it('reads again and calls apply on the new snapshot after a write conflict', async () => {
    const newer = registration(acme, { roles: { reviewer: ['form.read', 'form.create'] } });
    jest
      .spyOn(ConfigurationClient.prototype, 'getCoreDocument')
      .mockResolvedValueOnce(documentWith(4, [registration(acme)]) as never)
      .mockResolvedValueOnce(documentWith(5, [newer]) as never);
    const create = jest
      .spyOn(ConfigurationClient.prototype, 'createCoreRevision')
      .mockRejectedValueOnce(new ConflictError('changed'))
      .mockResolvedValueOnce(undefined);
    const apply = jest.fn((current: ApplicationRegistration) => ({ ...current, enabled: true }));

    await store().change(acme, 'intake-app', apply);

    expect(apply).toHaveBeenLastCalledWith(newer, [newer]);
    expect(create).toHaveBeenLastCalledWith(
      expect.objectContaining({ configuration: { registrations: [{ ...newer, enabled: true }] }, expectedRevision: 5 }),
    );
  });

  it('fails with a conflict that the error handler maps to 409 after 3 write conflicts', async () => {
    jest
      .spyOn(ConfigurationClient.prototype, 'getCoreDocument')
      .mockResolvedValue(documentWith(4, [registration(acme)]) as never);
    const create = jest
      .spyOn(ConfigurationClient.prototype, 'createCoreRevision')
      .mockRejectedValue(new ConflictError('changed'));

    await expect(store().change(acme, 'intake-app', (current) => current)).rejects.toBeInstanceOf(ConflictError);
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('does not write when apply throws', async () => {
    jest
      .spyOn(ConfigurationClient.prototype, 'getCoreDocument')
      .mockResolvedValueOnce(documentWith(4, [registration(acme)]) as never);
    const create = jest.spyOn(ConfigurationClient.prototype, 'createCoreRevision');
    const stop = new ConflictError('the registration changed after it was read');

    await expect(
      store().change(acme, 'intake-app', () => {
        throw stop;
      }),
    ).rejects.toBe(stop);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('createActiveCatalogueReader', () => {
  const directory = { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() };
  const tokenProvider = { getAccessToken: jest.fn() };

  afterEach(() => jest.restoreAllMocks());

  it('returns the active revision of platform:permission-catalogue, not the latest', async () => {
    const active = formCatalogue();
    let read: string;
    jest.spyOn(ConfigurationClient.prototype, 'getCoreDocument').mockImplementationOnce(async function (this: unknown) {
      read = documentOf(this);
      return {
        latest: { revision: 4, configuration: emptyCatalogue() },
        active: { revision: 3, configuration: active },
      };
    });

    const result = await createActiveCatalogueReader(directory, tokenProvider)();

    expect(read).toBe('platform:permission-catalogue');
    expect(result).toEqual(active);
  });

  it('returns an empty catalogue when no revision is active', async () => {
    jest.spyOn(ConfigurationClient.prototype, 'getCoreDocument').mockResolvedValueOnce({
      latest: { revision: 1, configuration: formCatalogue() },
    });

    await expect(createActiveCatalogueReader(directory, tokenProvider)()).resolves.toEqual(emptyCatalogue());
  });
});
