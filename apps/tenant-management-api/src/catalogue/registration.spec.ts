import { ConfigurationClient } from '@core-services/core-common';
import { permissionCatalogueSchema } from '@core-services/permission-catalogue';
import { registerCatalogueDefinition } from './registration';

describe('registerCatalogueDefinition', () => {
  const directory = { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() };
  const tokenProvider = { getAccessToken: jest.fn() };

  afterEach(() => jest.restoreAllMocks());

  it('adds the catalogue definition to the core configuration-service definitions', async () => {
    const update = jest.spyOn(ConfigurationClient.prototype, 'updateCoreEntries').mockResolvedValueOnce({});

    await registerCatalogueDefinition(directory, tokenProvider);

    expect(update).toHaveBeenCalledWith({
      'platform:permission-catalogue': {
        configurationSchema: permissionCatalogueSchema,
        description: expect.stringContaining('Permissions'),
      },
    });
  });
});
