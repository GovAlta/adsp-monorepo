import type {
  CatalogueError,
  CreateClientRequest,
  CreateRegistrationRequest,
  RegistrableClient,
  RegistrationView,
  TenantCatalogue,
  UpdateRegistrationRequest,
} from '@core-services/permission-catalogue';

export interface RegistrationTenant {
  id: string;
  name: string;
}

export interface RegistrationApi {
  getCatalogue(): Promise<TenantCatalogue>;
  getClients(): Promise<RegistrableClient[]>;
  /** Creates a public client in the tenant's realm. It has no roles. */
  createClient(request: CreateClientRequest): Promise<RegistrableClient>;
  /** Creates a client role and returns its name. */
  createClientRole(clientId: string, name: string): Promise<string>;
  list(): Promise<RegistrationView[]>;
  create(request: CreateRegistrationRequest): Promise<RegistrationView>;
  update(clientId: string, request: UpdateRegistrationRequest): Promise<RegistrationView>;
  delete(clientId: string): Promise<void>;
  /** The active tenants. A core token is needed: a tenant token gives only its own tenant. */
  listTenants(): Promise<RegistrationTenant[]>;
}

export class RegistrationConflictError extends Error {
  constructor(message: string) {
    super(message);
    Object.setPrototypeOf(this, RegistrationConflictError.prototype);
  }
}

export class RegistrationNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    Object.setPrototypeOf(this, RegistrationNotFoundError.prototype);
  }
}

export class RegistrationValidationError extends Error {
  constructor(
    message: string,
    public errors: CatalogueError[],
  ) {
    super(message);
    Object.setPrototypeOf(this, RegistrationValidationError.prototype);
  }
}
