import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { assertRolesDocumented } from './roles';

describe('assertRolesDocumented', () => {
  const write = (content: string) => {
    const file = join(mkdtempSync(join(tmpdir(), 'roles-')), 'test.swagger.yml');
    writeFileSync(file, content);
    return file;
  };

  it('accepts valid and missing extensions', () => {
    const file = write(`
/a:
  get:
    x-adsp-roles:
      anyOf: [urn:ads:platform:file-service:file-service-admin]
      configured: [fileType.readRoles]
      owner: true
      core: true
  post:
    x-adsp-roles: {}
  delete:
    description: not annotated yet
/b:
  get:
    security: []
    x-adsp-roles:
      anonymous: true
`);
    expect(() => assertRolesDocumented(file)).not.toThrow();
  });

  it('reads full documents with a paths property', () => {
    const file = write(`
openapi: 3.0.0
paths:
  /a:
    get:
      x-adsp-roles:
        anyOf: [file-service-admin]
`);
    expect(() => assertRolesDocumented(file)).toThrow(/GET \/a: role 'file-service-admin' is not fully qualified/);
  });

  it('reports unknown properties and wrong types', () => {
    const file = write(`
/a:
  get:
    x-adsp-roles:
      allOf: [urn:ads:platform:file-service:file-service-admin]
      core: 'yes'
      configured: fileType.readRoles
`);
    expect(() => assertRolesDocumented(file)).toThrow(
      /unknown property 'allOf'[\s\S]*configured must be a list[\s\S]*core must be true or false/,
    );
  });

  it('reports anonymous with other properties or without security: []', () => {
    const file = write(`
/a:
  get:
    x-adsp-roles:
      anonymous: true
      core: true
`);
    expect(() => assertRolesDocumented(file)).toThrow(/must not set other properties[\s\S]*needs security: \[\]/);
  });
});
