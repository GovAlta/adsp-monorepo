export const environment = {
  LOG_LEVEL: process.env['LOG_LEVEL'] || 'info',
  PORT: parseInt(process.env['PORT'] || '3000', 10),
  KEYCLOAK_ROOT_URL: process.env['KEYCLOAK_ROOT_URL'] || 'https://access.alpha.alberta.ca',
  DIRECTORY_URL: process.env['DIRECTORY_URL'] || 'https://directory-service.adsp.alberta.ca',
  CLIENT_ID: process.env['CLIENT_ID'] || 'urn:ads:platform:unified-workspace-service',
  CLIENT_SECRET: process.env['CLIENT_SECRET'] || '',
  REDIS_HOST: process.env['REDIS_HOST'] || 'localhost',
  REDIS_PORT: parseInt(process.env['REDIS_PORT'] || '6379', 10),
  REDIS_PASSWORD: process.env['REDIS_PASSWORD'] || '',
};
