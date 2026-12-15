export type KeycloakEnvironment = 'local' | 'dev' | 'uat' | 'prod';

// Same hosts as the agent service's access environments.
const KEYCLOAK_ENVIRONMENT_ORIGINS: Record<string, KeycloakEnvironment> = {
  'https://access.adsp-dev.gov.ab.ca': 'dev',
  'https://access-uat.alberta.ca': 'uat',
  'https://access.alberta.ca': 'prod',
};

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The environment of the Keycloak at the given URL, or undefined for an unknown host. */
export function getKeycloakEnvironment(keycloakRootUrl: string): KeycloakEnvironment | undefined {
  const url = new URL(keycloakRootUrl);
  return LOOPBACK_HOSTNAMES.has(url.hostname) ? 'local' : KEYCLOAK_ENVIRONMENT_ORIGINS[url.origin];
}
