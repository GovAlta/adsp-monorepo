import type { RegistrableClient, RegistrationView, TenantCatalogue } from '@core-services/permission-catalogue';
import axios from 'axios';
import {
  RegistrationApi,
  RegistrationConflictError,
  RegistrationNotFoundError,
  RegistrationValidationError,
} from './registrationApi';

const API_PATH = '/api/application-registration/v1';

function toError(err: unknown): Error {
  if (!axios.isAxiosError(err)) {
    return err instanceof Error ? err : new Error('Request failed.');
  }
  const { status, data } = err.response ?? {};
  const message = data?.errorMessage ?? err.message ?? 'Request failed.';
  if (status === 409) {
    return new RegistrationConflictError(message);
  }
  if (status === 404) {
    return new RegistrationNotFoundError(message);
  }
  if (status === 400 && Array.isArray(data?.errors)) {
    return new RegistrationValidationError(message, data.errors);
  }
  return new Error(message);
}

const registrationPath = (clientId: string) => `/registrations/${encodeURIComponent(clientId)}`;

export function createRegistrationApi(
  getBaseUrl: () => string | undefined,
  getToken: () => Promise<string>,
): RegistrationApi {
  const request = async <T>(method: 'get' | 'post' | 'put' | 'delete', path: string, data?: unknown): Promise<T> => {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
      throw new Error('Application registration service is not available.');
    }
    const token = await getToken();
    try {
      const { data: result } = await axios.request<T>({
        method,
        url: new URL(`${API_PATH}${path}`, baseUrl).href,
        data,
        headers: { Authorization: `Bearer ${token}` },
      });
      return result;
    } catch (err) {
      throw toError(err);
    }
  };

  return {
    getCatalogue: () => request<TenantCatalogue>('get', '/catalogue'),
    getClients: async () => (await request<{ clients: RegistrableClient[] }>('get', '/clients')).clients,
    list: async () => (await request<{ registrations: RegistrationView[] }>('get', '/registrations')).registrations,
    create: (createRequest) => request<RegistrationView>('post', '/registrations', createRequest),
    update: (clientId, updateRequest) => request<RegistrationView>('put', registrationPath(clientId), updateRequest),
    delete: async (clientId) => {
      await request<void>('delete', registrationPath(clientId));
    },
  };
}
