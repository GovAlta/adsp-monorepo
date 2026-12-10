import type { SaveCatalogueResult, StoredCatalogue } from '@core-services/permission-catalogue';
import axios from 'axios';
import { CatalogueConflictError, CatalogueValidationError, PermissionCatalogueApi } from './permissionCatalogueApi';

const CATALOGUE_PATH = '/api/permission-catalogue/v1/catalogue';

function toError(err: unknown): Error {
  if (!axios.isAxiosError(err)) {
    return err instanceof Error ? err : new Error('Request failed.');
  }
  const { status, data } = err.response ?? {};
  const message = data?.errorMessage ?? err.message ?? 'Request failed.';
  if (status === 409) {
    return new CatalogueConflictError(message);
  }
  if (status === 400 && Array.isArray(data?.errors)) {
    return new CatalogueValidationError(message, data.errors);
  }
  return new Error(message);
}

export function createPermissionCatalogueApi(
  getBaseUrl: () => string | undefined,
  getToken: () => Promise<string>,
): PermissionCatalogueApi {
  const request = async <T>(method: 'get' | 'put', data?: unknown): Promise<T> => {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
      throw new Error('Permission catalogue service is not available.');
    }
    const token = await getToken();
    try {
      const { data: result } = await axios.request<T>({
        method,
        url: new URL(CATALOGUE_PATH, baseUrl).href,
        data,
        headers: { Authorization: `Bearer ${token}` },
      });
      return result;
    } catch (err) {
      throw toError(err);
    }
  };

  return {
    get: () => request<StoredCatalogue>('get'),
    save: (saveRequest) => request<SaveCatalogueResult>('put', saveRequest),
  };
}
