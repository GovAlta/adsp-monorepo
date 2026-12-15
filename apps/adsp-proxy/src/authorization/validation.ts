import {
  ApplicationRegistration,
  applicationRegistrySchema,
  emptyCatalogue,
  PermissionCatalogue,
  validateCatalogue,
} from '@core-services/permission-catalogue';
import Ajv from 'ajv';

export type Parsed<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export interface ParsedRegistry {
  revision: number | null;
  registrations: ApplicationRegistration[];
}

const validateRegistry = new Ajv({ allErrors: true, strict: false }).compile(applicationRegistrySchema);

export function parseRegistry(body: unknown): Parsed<ParsedRegistry> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, errors: ['The registry is not an object.'] };
  }
  const { revision, registrations } = body as Record<string, unknown>;
  if (revision !== null && typeof revision !== 'number') {
    return { ok: false, errors: ['The registry revision is not a number or null.'] };
  }
  // The endpoint adds revision, which the stored document's schema does not allow.
  if (!validateRegistry({ registrations })) {
    return {
      ok: false,
      errors: validateRegistry.errors.map(({ instancePath, message }) => `${instancePath} ${message}`),
    };
  }
  return {
    ok: true,
    value: { revision: revision as number | null, registrations: registrations as ApplicationRegistration[] },
  };
}

export function parseCatalogue(catalogue: unknown): Parsed<PermissionCatalogue> {
  if (catalogue === undefined) {
    return { ok: true, value: emptyCatalogue() };
  }
  const errors = validateCatalogue(catalogue as PermissionCatalogue);
  return errors.length
    ? { ok: false, errors: errors.map(({ path, message }) => `${path}: ${message}`) }
    : { ok: true, value: catalogue as PermissionCatalogue };
}
