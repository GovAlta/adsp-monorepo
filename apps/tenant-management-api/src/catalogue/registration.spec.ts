import { ConfigurationClient } from '@core-services/core-common';
import { applicationRegistrySchema, permissionCatalogueSchema } from '@core-services/permission-catalogue';
import { realmPermissionsMonitorSchema } from '../realm-permissions/rules';
import { registerConfigurationDefinitions } from './registration';

describe('registerConfigurationDefinitions', () => {
  const directory = { getServiceUrl: jest.fn(), getResourceUrl: jest.fn() };
  const tokenProvider = { getAccessToken: jest.fn() };

  afterEach(() => jest.restoreAllMocks());

  it('adds the catalogue, registry and realm permissions monitor definitions to the core definitions, in one update', async () => {
    const update = jest.spyOn(ConfigurationClient.prototype, 'updateCoreEntries').mockResolvedValue({});

    await registerConfigurationDefinitions(directory, tokenProvider);

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      'platform:permission-catalogue': {
        configurationSchema: permissionCatalogueSchema,
        description: expect.stringContaining('Permissions'),
      },
      'platform:application-registry': {
        configurationSchema: applicationRegistrySchema,
        description:
          'Applications that the ADSP Proxy authorizes by application role, with the tenant that registered each one and the tenants where it applies.',
      },
      'platform:realm-permissions-monitor': {
        configurationSchema: realmPermissionsMonitorSchema,
        description: expect.stringContaining('realm permissions monitor'),
      },
    });
  });
});
