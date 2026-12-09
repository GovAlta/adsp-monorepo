export const PERMISSION_CATALOGUE_NAMESPACE = 'platform';
export const PERMISSION_CATALOGUE_NAME = 'permission-catalogue';
export const ADSP_ADMIN_ROLE = 'adsp-admin';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface PermissionEndpoint {
  method: HttpMethod;
  path: string;
}

export interface PermissionGroup {
  id: string;
  service: string;
  name: string;
  description?: string;
}

export interface Permission {
  id: string;
  name: string;
  description: string;
  service: string;
  group: string;
  endpoints: PermissionEndpoint[];
}

export interface CatalogueChange {
  userId: string;
  userName: string;
  at: string;
}

export interface PermissionCatalogue {
  lastChange?: CatalogueChange;
  groups: PermissionGroup[];
  permissions: Permission[];
}

export interface CatalogueError {
  path: string;
  message: string;
}

export interface StoredCatalogue {
  revision: number | null;
  lastUpdated: string | null;
  activeRevision: number | null;
  catalogue: PermissionCatalogue;
}

export interface SaveCatalogueRequest {
  expectedRevision: number | null;
  expectedLastUpdated: string | null;
  catalogue: PermissionCatalogue;
}

export interface SaveCatalogueResult {
  revision: number;
  lastUpdated: string;
  changed: boolean;
}
