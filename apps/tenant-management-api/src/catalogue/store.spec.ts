import { ConfigurationClient } from '@core-services/core-common';
import { emptyCatalogue } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { createCatalogueStore } from './store';

describe('createCatalogueStore', () => {
  const directory = { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() };
  const tokenProvider = { getAccessToken: jest.fn() };
  const lastUpdated = '2026-12-10T16:20:00.123Z';

  afterEach(() => jest.restoreAllMocks());

  it('maps the core document to the stored catalogue', async () => {
    jest.spyOn(ConfigurationClient.prototype, 'getCoreDocument').mockResolvedValueOnce({
      latest: { revision: 4, lastUpdated, configuration: formCatalogue() },
      active: { revision: 3, configuration: formCatalogue() },
    });

    const result = await createCatalogueStore(directory, tokenProvider).get();

    expect(result).toEqual({ revision: 4, lastUpdated, activeRevision: 3, catalogue: formCatalogue() });
  });

  it('gives nulls and an empty catalogue when the document does not exist', async () => {
    jest.spyOn(ConfigurationClient.prototype, 'getCoreDocument').mockResolvedValueOnce({});

    const result = await createCatalogueStore(directory, tokenProvider).get();

    expect(result).toEqual({ revision: null, lastUpdated: null, activeRevision: null, catalogue: emptyCatalogue() });
  });

  it('creates an active revision with the precondition', async () => {
    const create = jest
      .spyOn(ConfigurationClient.prototype, 'createCoreRevision')
      .mockResolvedValueOnce({ revision: 5, lastUpdated, configuration: formCatalogue() });

    const result = await createCatalogueStore(directory, tokenProvider).create(formCatalogue(), 4, lastUpdated);

    expect(create).toHaveBeenCalledWith({
      configuration: formCatalogue(),
      expectedRevision: 4,
      expectedLastUpdated: lastUpdated,
      setActive: true,
    });
    expect(result).toEqual({ revision: 5, lastUpdated });
  });

  it('activates a revision', async () => {
    const activate = jest.spyOn(ConfigurationClient.prototype, 'setCoreActiveRevision').mockResolvedValueOnce();

    await createCatalogueStore(directory, tokenProvider).activate(4);

    expect(activate).toHaveBeenCalledWith(4);
  });
});
