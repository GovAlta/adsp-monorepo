import { readFileSync } from 'fs';
import { parse } from 'yaml';

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head', 'trace'];
const PROPERTIES = ['anyOf', 'configured', 'owner', 'core', 'anonymous'];
const QUALIFIED_ROLE = /^urn:ads:platform:[a-z0-9-]+:[^:\s]+$/;

type Operation = { security?: unknown[]; 'x-adsp-roles'?: unknown };

function problemsOf(name: string, operation: Operation): string[] {
  const roles = operation['x-adsp-roles'];
  if (roles === undefined) {
    return [];
  }
  if (!roles || typeof roles !== 'object' || Array.isArray(roles)) {
    return [`${name}: x-adsp-roles must be an object`];
  }

  const value = roles as Record<string, unknown>;
  const problems = Object.keys(value)
    .filter((key) => !PROPERTIES.includes(key))
    .map((key) => `${name}: x-adsp-roles has unknown property '${key}'`);

  for (const key of ['anyOf', 'configured']) {
    if (
      key in value &&
      (!Array.isArray(value[key]) || !(value[key] as unknown[]).every((v) => typeof v === 'string'))
    ) {
      problems.push(`${name}: x-adsp-roles.${key} must be a list of strings`);
    }
  }
  for (const key of ['owner', 'core', 'anonymous']) {
    if (key in value && typeof value[key] !== 'boolean') {
      problems.push(`${name}: x-adsp-roles.${key} must be true or false`);
    }
  }

  ((Array.isArray(value.anyOf) ? value.anyOf : []) as string[])
    .filter((role) => !QUALIFIED_ROLE.test(role))
    .forEach((role) =>
      problems.push(`${name}: role '${role}' is not fully qualified (urn:ads:platform:<service>:<role>)`),
    );

  if (value.anonymous === true) {
    if (Object.keys(value).length > 1) {
      problems.push(`${name}: x-adsp-roles with anonymous: true must not set other properties`);
    }
    if (!Array.isArray(operation.security) || operation.security.length !== 0) {
      problems.push(`${name}: x-adsp-roles anonymous: true needs security: []`);
    }
  }
  return problems;
}

/**
 * Checks the x-adsp-roles extension of every operation in a swagger (OpenAPI) YAML file against the format in
 * architecture/api-documentation-maintenance.md, and throws listing every problem found. Operations without the
 * extension are skipped, since services are annotated one at a time.
 */
export function assertRolesDocumented(swaggerFile: string): void {
  const document = parse(readFileSync(swaggerFile, 'utf8'));
  // Service swagger files are either full documents or swagger-jsdoc fragments with paths at the root.
  const paths: Record<string, Record<string, Operation>> = document.paths || document;

  const problems = Object.entries(paths)
    .filter(([path]) => path.startsWith('/'))
    .flatMap(([path, item]) =>
      HTTP_METHODS.filter((method) => item[method]).flatMap((method) =>
        problemsOf(`${method.toUpperCase()} ${path}`, item[method]),
      ),
    );

  if (problems.length > 0) {
    throw new Error(`Invalid x-adsp-roles:\n${problems.join('\n')}`);
  }
}
