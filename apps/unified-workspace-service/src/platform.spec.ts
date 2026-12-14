import { WorkspaceAuditActions } from './audit';
import { createEnvironment } from './environments/environment';
import { platformOptions } from './platform';

const valid = {
  NODE_ENV: 'production',
  DIRECTORY_URL: 'https://directory.example',
  KEYCLOAK_ISSUER: 'https://access.example/auth/realms/core',
  KEYCLOAK_ROOT_URL: 'https://access.example',
  KEYCLOAK_SERVICE_CLIENT_SECRET: 'service-secret-of-32-characters!',
};

describe('platformOptions', () => {
  it("starts the SDK as the workspace's core service account", () => {
    const options = platformOptions(createEnvironment(valid, jest.fn()));

    expect(options).toMatchObject({ clientSecret: valid.KEYCLOAK_SERVICE_CLIENT_SECRET });
    expect(options.serviceId.toString()).toBe('urn:ads:platform:unified-workspace-service');
    expect(options.accessServiceUrl.href).toBe('https://access.example/');
    expect(options.directoryUrl.href).toBe('https://directory.example/');
    expect(options.auditActions).toBe(WorkspaceAuditActions);
  });

  it('leaves the shared action catalog alone when registration is off', () => {
    const options = platformOptions(createEnvironment({ ...valid, REGISTER_AUDIT_ACTIONS: 'false' }, jest.fn()));

    expect(options.auditActions).toBeUndefined();
  });
});
