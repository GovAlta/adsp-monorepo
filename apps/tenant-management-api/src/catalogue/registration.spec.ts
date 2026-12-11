import { ConfigurationClient } from '@core-services/core-common';
import {
  applicationRegistrationsSchema,
  applicationRegistrySchema,
  permissionCatalogueSchema,
} from '@core-services/permission-catalogue';
import { registerCatalogueDefinition } from './registration';

describe('registerCatalogueDefinition', () => {
  const directory = { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() };
  const tokenProvider = { getAccessToken: jest.fn() };

  afterEach(() => jest.restoreAllMocks());

  it('adds the catalogue and registration definitions to the core definitions in one update', async () => {
    const update = jest.spyOn(ConfigurationClient.prototype, 'updateCoreEntries').mockResolvedValue({});

    await registerCatalogueDefinition(directory, tokenProvider);

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      'platform:permission-catalogue': {
        configurationSchema: permissionCatalogueSchema,
        description: expect.stringContaining('Permissions'),
      },
      'platform:application-registrations': {
        configurationSchema: applicationRegistrationsSchema,
        description:
          'Applications of the tenant that the ADSP Proxy authorizes by application role, and the permissions each role grants.',
      },
      'platform:application-registry': {
        configurationSchema: applicationRegistrySchema,
        description:
          'Applications that the ADSP Proxy authorizes by application role, with the tenant that registered each one and the tenants where it applies.',
      },
    });
  });
});
