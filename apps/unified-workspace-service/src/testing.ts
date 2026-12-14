import type { PlatformRole } from './session/router';

interface TestUserOptions {
  platformRole?: PlatformRole;
  bearer?: string;
  id?: string;
}

export function testUser({
  platformRole = 'none',
  bearer = 'user-token',
  id = 'user-1',
}: TestUserOptions = {}): Express.User {
  return {
    id,
    name: 'Pat',
    email: 'pat@gov.ab.ca',
    roles: [],
    isCore: true,
    platformRole,
    token: {
      bearer,
      azp: 'unified-workspace',
      aud: 'urn:ads:platform:tenant-service',
      iss: 'https://access.example/auth/realms/core',
      email_verified: true,
    },
  };
}
