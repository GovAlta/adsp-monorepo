import { adspId, ServiceDirectory, TenantService, TokenProvider } from '@abgov/adsp-service-sdk';
import { ConfigurationClient } from '@core-services/core-common';
import {
  PERMISSION_CATALOGUE_NAME,
  PERMISSION_CATALOGUE_NAMESPACE,
  PermissionCatalogue,
} from '@core-services/permission-catalogue';
import axios from 'axios';

const REGISTRY_PATH = '/api/application-registration/v1/registry';

export type RegistryRead = { changed: false } | { changed: true; etag: string | undefined; body: unknown };

export interface RegistrySource {
  read(etag: string | undefined): Promise<RegistryRead>;
}

export interface CatalogueRead {
  revision: number | null;
  // An UPDATE or REPLACE in configuration-service changes a revision in place, with the same number.
  lastUpdated: string | null;
  catalogue: unknown;
}

export interface CatalogueSource {
  read(): Promise<CatalogueRead>;
}

export interface TenantRealm {
  id: string;
  realm: string;
}

export interface TenantSource {
  read(): Promise<TenantRealm[]>;
}

// Sets the default request timeout of axios, which the SDK and ConfigurationClient also use. Without it, one request
// that never gets an answer stops the poll for good, because a poll does not start while another one runs.
export function limitRequestTime(timeoutMs: number): void {
  axios.defaults.timeout = timeoutMs;
}

export function createRegistrySource(directory: ServiceDirectory, tokenProvider: TokenProvider): RegistrySource {
  return {
    read: async (etag) => {
      const serviceUrl = await directory.getServiceUrl(adspId`urn:ads:platform:tenant-service`);
      const token = await tokenProvider.getAccessToken();
      const { status, headers, data } = await axios.get(new URL(REGISTRY_PATH, serviceUrl).href, {
        headers: { Authorization: `Bearer ${token}`, ...(etag ? { 'If-None-Match': etag } : {}) },
        validateStatus: (status) => status === 200 || status === 304,
      });
      return status === 304 ? { changed: false } : { changed: true, etag: headers.etag, body: data };
    },
  };
}

export function createCatalogueSource(directory: ServiceDirectory, tokenProvider: TokenProvider): CatalogueSource {
  const client = new ConfigurationClient<PermissionCatalogue>(
    directory,
    tokenProvider,
    PERMISSION_CATALOGUE_NAMESPACE,
    PERMISSION_CATALOGUE_NAME,
  );
  return {
    read: async () => {
      const { active } = await client.getCoreDocument();
      return {
        revision: active?.revision ?? null,
        lastUpdated: active?.lastUpdated ?? null,
        catalogue: active?.configuration,
      };
    },
  };
}

export function createTenantSource(tenantService: Pick<TenantService, 'getTenants'>): TenantSource {
  return {
    read: async () => (await tenantService.getTenants()).map(({ id, realm }) => ({ id: `${id}`, realm })),
  };
}
