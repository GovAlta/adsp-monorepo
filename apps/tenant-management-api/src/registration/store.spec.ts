import { adspId } from '@abgov/adsp-service-sdk';
import { ConfigurationClient } from '@core-services/core-common';
import { emptyCatalogue } from '@core-services/permission-catalogue';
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
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/acme`;
  const registration = { clientId: 'urn:ads:acme:intake-app', enabled: false, roles: { reviewer: ['form.read'] } };

  afterEach(() => jest.restoreAllMocks());

  it('reads the tenant document platform:application-registrations', async () => {
    let read: string;
    const get = jest
      .spyOn(ConfigurationClient.prototype, 'getTenantConfiguration')
      .mockImplementationOnce(async function (this: unknown) {
        read = documentOf(this);
        return { [registration.clientId]: registration };
      });

    const result = await createRegistrationStore(directory, tokenProvider).getAll(tenantId);

    expect(read).toBe('platform:application-registrations');
    expect(get).toHaveBeenCalledWith(tenantId);
    expect(result).toEqual({ [registration.clientId]: registration });
  });

  it('gives an empty map when the tenant has no document', async () => {
    jest.spyOn(ConfigurationClient.prototype, 'getTenantConfiguration').mockResolvedValueOnce(null);

    await expect(createRegistrationStore(directory, tokenProvider).getAll(tenantId)).resolves.toEqual({});
  });

  it('saves a registration under its client ID key only', async () => {
    let written: string;
    const update = jest
      .spyOn(ConfigurationClient.prototype, 'updateEntries')
      .mockImplementationOnce(async function (this: unknown) {
        written = documentOf(this);
        return {};
      });

    await createRegistrationStore(directory, tokenProvider).save(tenantId, registration);

    expect(written).toBe('platform:application-registrations');
    expect(update).toHaveBeenCalledWith(tenantId, { 'urn:ads:acme:intake-app': registration });
  });

  it('deletes the client ID key', async () => {
    const remove = jest.spyOn(ConfigurationClient.prototype, 'deleteEntry').mockResolvedValueOnce({});

    await createRegistrationStore(directory, tokenProvider).delete(tenantId, 'urn:ads:acme:intake-app');

    expect(remove).toHaveBeenCalledWith(tenantId, 'urn:ads:acme:intake-app');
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
