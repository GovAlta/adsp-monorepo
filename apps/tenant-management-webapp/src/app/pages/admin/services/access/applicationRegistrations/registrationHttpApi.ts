import type { RegistrableClient, RegistrationView, TenantCatalogue } from '@core-services/permission-catalogue';
import axios from 'axios';
import {
  RegistrationApi,
  RegistrationConflictError,
  RegistrationNotFoundError,
  RegistrationValidationError,
} from './registrationApi';

const API_PATH = '/api/application-registration/v1';

const SIGN_IN_MESSAGE =
  'The registration service did not accept your sign-in. Sign out, sign in again, and reload this page. If the problem continues, contact the ADSP team.';
const ROLE_MESSAGE =
  'You need the tenant-admin role of the urn:ads:platform:tenant-service client. Ask an admin of your tenant to give you this role in Keycloak. Then sign out and sign in again.';
const KEYCLOAK_MESSAGE =
  'Keycloak does not let your account read the clients of this realm. Ask an admin of your tenant to give you the view-clients role of the realm-management client in Keycloak. Then sign out and sign in again.';
const UNAVAILABLE_MESSAGE =
  'The application registration service is not available in this environment. Contact the ADSP team.';
const RETRY_MESSAGE =
  'The application registration service did not respond. Try again in a few minutes. If the problem continues, contact the ADSP team.';

// A 404 on a list means the API itself is missing; on one registration it means the registration is gone.
function toError(err: unknown, isListRequest: boolean): Error {
  if (!axios.isAxiosError(err)) {
    return err instanceof Error ? err : new Error('Request failed.');
  }
  const { status, data } = err.response ?? {};
  const message = data?.errorMessage ?? err.message ?? 'Request failed.';
  if (!status || status >= 500) {
    return new Error(RETRY_MESSAGE);
  }
  if (status === 401) {
    return new Error(SIGN_IN_MESSAGE);
  }
  if (status === 403) {
    // The API words a Keycloak refusal as "not permitted to read the clients of the realm".
    return new Error(String(message).includes('read the clients of the realm') ? KEYCLOAK_MESSAGE : ROLE_MESSAGE);
  }
  if (status === 404) {
    return isListRequest ? new Error(UNAVAILABLE_MESSAGE) : new RegistrationNotFoundError(message);
  }
  if (status === 409) {
    return new RegistrationConflictError(message);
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
    const isListRequest = method === 'get' && !path.startsWith('/registrations/');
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
      throw toError(err, isListRequest);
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
