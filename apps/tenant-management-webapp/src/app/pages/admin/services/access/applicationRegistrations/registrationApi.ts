import type {
  CatalogueError,
  CreateRegistrationRequest,
  RegistrableClient,
  RegistrationView,
  TenantCatalogue,
  UpdateRegistrationRequest,
} from '@core-services/permission-catalogue';

export interface RegistrationApi {
  getCatalogue(): Promise<TenantCatalogue>;
  getClients(): Promise<RegistrableClient[]>;
  list(): Promise<RegistrationView[]>;
  create(request: CreateRegistrationRequest): Promise<RegistrationView>;
  update(clientId: string, request: UpdateRegistrationRequest): Promise<RegistrationView>;
  delete(clientId: string): Promise<void>;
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
