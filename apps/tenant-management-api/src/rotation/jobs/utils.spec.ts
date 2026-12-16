import { getKeycloakEnvironment } from './utils';

describe('getKeycloakEnvironment', () => {
  it.each([
    ['https://access.adsp-dev.gov.ab.ca', 'dev'],
    ['https://access.adsp-dev.gov.ab.ca/auth', 'dev'],
    ['https://access-uat.alberta.ca', 'uat'],
    ['https://access.alberta.ca', 'prod'],
    ['http://localhost:8080', 'local'],
    ['http://127.0.0.1:8080', 'local'],
  ])('resolves %s to %s', (url, environment) => {
    expect(getKeycloakEnvironment(url)).toBe(environment);
  });

  it('resolves an unknown host to no environment', () => {
    expect(getKeycloakEnvironment('https://access-dev.os99.gov.ab.ca')).toBeUndefined();
  });
});
