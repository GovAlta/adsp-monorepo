import { CoreSessionExpiredError } from '@lib/coreSession';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import axios from 'axios';
import { CatalogueConflictError, CatalogueValidationError } from './permissionCatalogueApi';
import { createPermissionCatalogueApi } from './permissionCatalogueHttpApi';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('createPermissionCatalogueApi', () => {
  const url = 'https://tenant.example.com/api/permission-catalogue/v1/catalogue';
  const api = createPermissionCatalogueApi(
    () => 'https://tenant.example.com',
    async () => 'core-token',
  );
  const httpError = (status: number, data: unknown) => ({ response: { status, data } });

  beforeEach(() => {
    axiosMock.request.mockReset();
    axiosMock.isAxiosError.mockImplementation((err) => !!(err as { response?: unknown })?.response);
  });

  it('gets the catalogue with the core token', async () => {
    const stored = { revision: 4, lastUpdated: '2026-12-10T16:20:00.123Z', activeRevision: 4, catalogue: formCatalogue() };
    axiosMock.request.mockResolvedValueOnce({ data: stored });

    expect(await api.get()).toEqual(stored);
    expect(axiosMock.request).toHaveBeenCalledWith({
      method: 'get',
      url,
      data: undefined,
      headers: { Authorization: 'Bearer core-token' },
    });
  });

  it('saves the catalogue with PUT', async () => {
    const request = { expectedRevision: 4, expectedLastUpdated: '2026-12-10T16:20:00.123Z', catalogue: formCatalogue() };
    axiosMock.request.mockResolvedValueOnce({ data: { revision: 5, lastUpdated: '2026-12-10T16:25:00.000Z', changed: true } });

    expect(await api.save(request)).toEqual({ revision: 5, lastUpdated: '2026-12-10T16:25:00.000Z', changed: true });
    expect(axiosMock.request).toHaveBeenCalledWith(expect.objectContaining({ method: 'put', url, data: request }));
  });

  it('throws CatalogueConflictError for 409', async () => {
    axiosMock.request.mockRejectedValueOnce(httpError(409, { errorMessage: 'Revision 4 is not the latest revision.' }));

    await expect(api.get()).rejects.toBeInstanceOf(CatalogueConflictError);
  });

  it('throws CatalogueValidationError with the errors for a 400 that has errors', async () => {
    const errors = [{ path: 'permissions[5].id', message: "Permission ID 'form.read' is used more than once." }];
    axiosMock.request.mockRejectedValueOnce(httpError(400, { errorMessage: 'The permission catalogue is not valid.', errors }));

    const error = await api.save({ expectedRevision: 4, expectedLastUpdated: null, catalogue: formCatalogue() }).catch((e) => e);

    expect(error).toBeInstanceOf(CatalogueValidationError);
    expect(error.errors).toEqual(errors);
    expect(error.message).toBe('The permission catalogue is not valid.');
  });

  it('throws an Error with the API message for other failures', async () => {
    axiosMock.request.mockRejectedValueOnce(httpError(500, { errorMessage: 'Configuration service is not available.' }));

    await expect(api.get()).rejects.toThrow('Configuration service is not available.');
  });

  it('passes CoreSessionExpiredError from the token through unchanged', async () => {
    const expired = createPermissionCatalogueApi(
      () => 'https://tenant.example.com',
      async () => {
        throw new CoreSessionExpiredError();
      },
    );

    await expect(expired.get()).rejects.toBeInstanceOf(CoreSessionExpiredError);
    expect(axiosMock.request).not.toHaveBeenCalled();
  });

  it('throws when the tenant service URL is not known', async () => {
    const noUrl = createPermissionCatalogueApi(
      () => undefined,
      async () => 'core-token',
    );

    await expect(noUrl.get()).rejects.toThrow('Permission catalogue service is not available.');
  });
});
