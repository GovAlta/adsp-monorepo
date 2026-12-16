import axios, { AxiosInstance } from 'axios';
import { Tenant } from './models';
import { TenantApi as TenantApiConfig } from '@store/config/models';

interface TenantsResponse {
  results: Tenant[];
}

/** A null limit means the user is exempt from the tenant creation limit. */
export interface CreationAllowance {
  limit: number | null;
  used: number;
  remaining: number | null;
}

interface UserIdResponse {
  userIdInCore: string;
}

interface CheckIdPInCoreResponse {
  hasDefaultIdpInCore: string;
}

/** Carries the server's errorMessage and the HTTP status, so callers can react to specific statuses. */
export class TenantRequestError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export class TenantApi {
  private http: AxiosInstance;
  constructor(config: TenantApiConfig, token: string) {
    if (!token) {
      throw new Error('missing auth token = tenant api');
    }

    this.http = axios.create({ baseURL: config.host });
    this.http.interceptors.request.use((config) => {
      config.headers.Authorization = `Bearer ${token}`;
      config.headers['Content-Type'] = 'application/json;charset=UTF-8';
      return config;
    });
  }

  async createTenant(name: string): Promise<Tenant> {
    const url = '/api/tenant/v2/tenants';
    const res = await this.http
      .post(url, {
        name: name,
      })
      .catch(function (error) {
        throw new TenantRequestError(error?.response?.data.errorMessage, error?.response?.status);
      });
    return res.data;
  }

  async getCreationAllowance(): Promise<CreationAllowance> {
    const { data } = await this.http.get<CreationAllowance>('/api/tenant/v2/creation-limit');
    return data;
  }

  async getTenantById(id: string): Promise<Tenant> {
    const url = `/api/tenant/v2/tenants/${id}`;
    const { data } = await this.http.get<Tenant>(url);
    return data;
  }

  async fetchTenantByRealm(realm: string): Promise<Tenant> {
    const url = '/api/tenant/v2/tenants';
    const { data } = await this.http.get<TenantsResponse>(url, { params: { realm } });

    return data.results[0];
  }

  async fetchTenantsByEmail(adminEmail: string): Promise<Tenant[]> {
    const url = '/api/tenant/v2/tenants';
    const { data } = await this.http.get<TenantsResponse>(url, { params: { adminEmail } });

    return data.results;
  }
}

export const callFetchUserIdInCoreByEmail = async (url: string, token: string, email: string): Promise<string> => {
  const { data } = await axios.get<UserIdResponse>(url, {
    headers: { Authorization: `Bearer ${token}` },
    params: { email },
  });
  return data?.userIdInCore;
};

export const callCheckUserIdpInCore = async (url: string, token: string, userId: string): Promise<string> => {
  const { data } = await axios.get<CheckIdPInCoreResponse>(url, {
    headers: { Authorization: `Bearer ${token}` },
    params: { userId },
  });
  return data?.hasDefaultIdpInCore;
};

export const callFetchUserIdInTenantByEmail = async (url: string, token: string, email: string): Promise<string> => {
  const { data } = await axios.get(url, {
    headers: { Authorization: `Bearer ${token}` },
    params: { email },
  });
  return data?.[0]?.id;
};

export const callDeleteUserIdPFromCore = async (
  url: string,
  token: string,
  userId: string,
  realm: string
): Promise<void> => {
  try {
    await axios.delete(url, {
      headers: { Authorization: `Bearer ${token}` },
      params: { userId, realm },
    });
  } catch (err) {
    if (err?.response?.status === 400) {
      if (err?.response?.data?.errorMessage?.includes('due to Request failed with status code 404')) {
        throw new Error(`Cannot find the goa-ad IdP in the ${realm} for the user.`);
      }
    }

    throw new Error(`Error deleting user IdP: ${err?.response?.data?.errorMessage || err?.message}`);
  }
};
