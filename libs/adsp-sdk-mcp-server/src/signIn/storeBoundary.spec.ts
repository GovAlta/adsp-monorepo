import { readdirSync, readFileSync } from 'fs';
import { dirname, join, relative, resolve, sep } from 'path';

const SRC = join(__dirname, '..');

interface Import {
  names: string[];
  /** Workspace-relative for local modules, such as `signIn/store`; the package name otherwise. */
  module: string;
}

function sourceFiles(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'fixtures' ? [] : sourceFiles(path);
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

const fromSrc = (path: string) => relative(SRC, path).split(sep).join('/');

function importsOf(file: string): Import[] {
  const source = readFileSync(file, 'utf8');
  return [...source.matchAll(/import\s+(?:type\s+)?([\s\S]*?)\s+from\s+'([^']+)'/g)].map(([, clause, from]) => ({
    names: (clause.match(/\{([\s\S]*)\}/)?.[1] ?? clause)
      .split(',')
      .map(
        (name) =>
          name
            .replace(/^\s*type\s+/, '')
            .trim()
            .split(/\s+as\s+/)[0],
      )
      .filter(Boolean),
    module: from.startsWith('.') ? fromSrc(resolve(dirname(file), from)) : from,
  }));
}

const files = sourceFiles().map((path) => ({ path: fromSrc(path), imports: importsOf(path), source: path }));
const importers = (module: string, name?: string) =>
  files
    .filter(({ imports }) => imports.some((i) => i.module === module && (!name || i.names.includes(name))))
    .map(({ path }) => path)
    .sort();

describe('sign-in store boundary', () => {
  it('finds the modules it guards, so a rename cannot make it pass vacuously', () => {
    expect(importers('signIn/store').length).toBeGreaterThan(0);
    expect(files.filter(({ path }) => path.startsWith('tools/')).length).toBeGreaterThan(0);
  });

  it('lets only the Redis store module talk to Redis', () => {
    const redisClients = files
      .filter(({ imports }) => imports.some(({ module }) => /^redis\d*$/.test(module)))
      .map(({ path }) => path);

    expect(redisClients).toEqual(['signIn/redisStore.ts']);
  });

  it('builds stores only in createSignInStore, with the in-memory default of the sign-in flow', () => {
    expect(importers('signIn/redisStore')).toEqual(['signIn/createSignInStore.ts']);
    expect(importers('signIn/store', 'createMemorySignInStore')).toEqual([
      'http.ts',
      'signIn/createSignInStore.ts',
      'signIn/serverSignIn.ts',
    ]);
  });

  it('lets tools reach sign-in only through CallerSignIn, never the store or the sign-in flow', () => {
    const allowed: Record<string, string[]> = {
      'signIn/store': ['StoreUnavailableError'],
      'signIn/serverSignIn': [
        'ServerToken',
        'TenantSignInRejectedError',
        'CoreEmailUnverifiedError',
        'NotATenantRealmError',
      ],
    };
    const reached = files
      .filter(({ path }) => path.startsWith('tools/'))
      .flatMap(({ path, imports }) =>
        imports
          .filter(({ module }) => module.startsWith('signIn/'))
          .flatMap(({ module, names }) =>
            names.filter((name) => !allowed[module]?.includes(name)).map((name) => `${path}: ${module}.${name}`),
          ),
      );

    expect(reached).toEqual([]);
  });

  it('keeps sign-in store keys out of every tool', () => {
    const keyed = files
      .filter(({ path }) => path.startsWith('tools/'))
      .filter(({ source }) => /[`'"](token|pending|pending-for|rejected|lock):/.test(readFileSync(source, 'utf8')))
      .map(({ path }) => path);

    expect(keyed).toEqual([]);
  });
});
