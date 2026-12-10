import type {
  CatalogueError,
  SaveCatalogueRequest,
  SaveCatalogueResult,
  StoredCatalogue,
} from '@core-services/permission-catalogue';

export interface PermissionCatalogueApi {
  get(): Promise<StoredCatalogue>;
  save(request: SaveCatalogueRequest): Promise<SaveCatalogueResult>;
}

export class CatalogueConflictError extends Error {
  constructor(message: string) {
    super(message);
    Object.setPrototypeOf(this, CatalogueConflictError.prototype);
  }
}

export class CatalogueValidationError extends Error {
  constructor(
    message: string,
    public errors: CatalogueError[],
  ) {
    super(message);
    Object.setPrototypeOf(this, CatalogueValidationError.prototype);
  }
}
