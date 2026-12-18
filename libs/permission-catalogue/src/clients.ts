import type { CatalogueError } from './types';

// Keycloak keeps client IDs, client names, client role names and redirect URIs in columns of 255 characters.
const MAX_LENGTH = 255;

export interface CreateClientRequest {
  clientId: string;
  name: string;
  redirectUris: string[];
}

export interface CreateClientRoleRequest {
  name: string;
}

function textError(path: string, noun: string, value: string): CatalogueError | undefined {
  if (!value.trim()) {
    return { path, message: `Enter a ${noun}.` };
  }
  if (value !== value.trim()) {
    return { path, message: `Remove the spaces at the start and end of the ${noun}.` };
  }
  if (value.length > MAX_LENGTH) {
    return { path, message: `The ${noun} can have a maximum of ${MAX_LENGTH} characters.` };
  }
  return undefined;
}

// Keycloak accepts a * only as the last character of a redirect URI.
export function isRedirectUri(value: string): boolean {
  const base = value.endsWith('*') ? value.slice(0, -1) : value;
  if (base.includes('*') || value.length > MAX_LENGTH) {
    return false;
  }
  try {
    const { protocol, hostname } = new URL(base);
    return (protocol === 'https:' || protocol === 'http:') && !!hostname;
  } catch {
    return false;
  }
}

export function validateCreateClientRequest({ clientId, name, redirectUris }: CreateClientRequest): CatalogueError[] {
  const errors = [textError('clientId', 'client ID', clientId), textError('name', 'name', name)].filter(Boolean);
  if (!redirectUris.length) {
    errors.push({ path: 'redirectUris', message: 'Enter at least one redirect URI.' });
  }
  redirectUris.forEach((uri, index) => {
    if (!isRedirectUri(uri)) {
      errors.push({
        path: `redirectUris[${index}]`,
        message: `'${uri}' is not a valid redirect URI. Enter an http or https URL. Only the last character can be *.`,
      });
    }
  });
  return errors;
}

export function validateClientRoleName(name: string): CatalogueError[] {
  return [textError('name', 'role name', name)].filter(Boolean);
}
