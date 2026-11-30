import { AxiosError } from 'axios';
import { serializeError } from './errorSerializer';

const SYNTHETIC_SECRET = 'synthetic-secret-sentinel-5808';
const IDENTIFIABLE_SECRET_FRAGMENT = 'secret-sentinel-5808';
const TRUNCATION_MARKER = '…[truncated]';

function json(value: unknown): string {
  return JSON.stringify(value);
}

function expectNoSecret(value: unknown): void {
  const output = json(value);
  expect(output).not.toContain(SYNTHETIC_SECRET);
  expect(output).not.toContain(IDENTIFIABLE_SECRET_FRAGMENT);
}

describe('serializeError', () => {
  describe('supported inputs and fields', () => {
    it('serializes a native Error as a plain JSON-compatible object', () => {
      const result = serializeError(new Error('operation failed'));

      expect(result).toEqual({ name: 'Error', message: 'operation failed' });
      expect(JSON.parse(json(result))).toEqual(result);
    });

    it('retains the name of a native Error subclass', () => {
      expect(serializeError(new TypeError('wrong type'))).toMatchObject({ name: 'TypeError', message: 'wrong type' });
    });

    it('extracts only approved custom error fields', () => {
      const error = new Error('custom failure') as Error & {
        code: string;
        status: number;
        method: string;
        arbitrary: unknown;
      };
      error.name = 'CustomError';
      error.code = 'CUSTOM_FAILURE';
      error.status = 409;
      error.method = 'patch';
      error.arbitrary = { secret: SYNTHETIC_SECRET };

      const result = serializeError(error);

      expect(result).toEqual({
        name: 'CustomError',
        message: 'custom failure',
        code: 'CUSTOM_FAILURE',
        status: 409,
        method: 'PATCH',
      });
      expectNoSecret(result);
    });

    it('extracts a validated GoA-style extra.statusCode without copying extra metadata', () => {
      const error = new Error('not found') as Error & { extra: Record<string, unknown> };
      error.extra = { statusCode: 404, password: SYNTHETIC_SECRET };

      const result = serializeError(error);

      expect(result.status).toBe(404);
      expectNoSecret(result);
    });

    it('normalizes primitive rejection values without object coercion', () => {
      expect(serializeError('plain rejection')).toEqual({ name: 'NonError', message: 'plain rejection' });
      expect(serializeError(42)).toEqual({ name: 'NonError', message: '42' });
      expect(serializeError(false)).toEqual({ name: 'NonError', message: 'false' });
      expect(serializeError(12n)).toEqual({ name: 'NonError', message: '12n' });
      expect(serializeError(null)).toEqual({ name: 'NonError', message: 'Thrown value was null' });
      expect(serializeError(undefined)).toEqual({ name: 'NonError', message: 'Thrown value was undefined' });
      expect(serializeError(Symbol(SYNTHETIC_SECRET))).toEqual({
        name: 'NonError',
        message: 'Thrown value was a symbol',
      });
    });

    it('uses a deterministic representation for an unknown object', () => {
      expect(serializeError({ arbitrary: SYNTHETIC_SECRET })).toEqual({
        name: 'UnknownError',
        message: 'Unknown thrown object',
      });
    });

    it('omits invalid status and method values', () => {
      const result = serializeError({
        name: 'BadFields',
        message: 'bad fields',
        status: 999,
        statusCode: Number.NaN,
        method: 'GET\nINJECT',
      });

      expect(result).toEqual({ name: 'BadFields', message: 'bad fields' });
    });
  });

  describe('Axios field handling', () => {
    function axiosError(): AxiosError {
      return new AxiosError(
        `Request failed for bearer ${SYNTHETIC_SECRET}`,
        'ERR_BAD_RESPONSE',
        {
          method: 'post',
          url: `https://user:${SYNTHETIC_SECRET}@api.example.test/private?access_token=${SYNTHETIC_SECRET}`,
          headers: { Authorization: `Bearer ${SYNTHETIC_SECRET}`, Cookie: `session=${SYNTHETIC_SECRET}` },
          data: { password: SYNTHETIC_SECRET },
        } as never,
        { socketSecret: SYNTHETIC_SECRET },
        {
          status: 503,
          statusText: 'Unavailable',
          headers: { 'set-cookie': [`session=${SYNTHETIC_SECRET}`] },
          config: {} as never,
          data: { access_token: SYNTHETIC_SECRET },
        },
      );
    }

    it('extracts only approved Axios operational fields', () => {
      const error = axiosError();
      const toJSON = jest.fn(() => {
        throw new Error('must not run');
      });
      Object.defineProperty(error, 'toJSON', { configurable: true, value: toJSON });

      const result = serializeError(error);

      expect(result).toMatchObject({
        name: 'AxiosError',
        code: 'ERR_BAD_RESPONSE',
        status: 503,
        method: 'POST',
      });
      expect(result).not.toHaveProperty('origin');
      expect(result).not.toHaveProperty('config');
      expect(result).not.toHaveProperty('request');
      expect(result).not.toHaveProperty('response');
      expect(toJSON).not.toHaveBeenCalled();
      expectNoSecret(result);
    });

    it('returns only a validated HTTP(S) origin when explicitly enabled', () => {
      const result = serializeError(axiosError(), { includeOrigin: true });

      expect(result.origin).toBe('https://api.example.test');
      expectNoSecret(result);
    });

    it.each([
      ['file URL', 'file:///private/tmp/file'],
      ['opaque URL', 'data:text/plain,hello'],
      ['malformed URL', 'not a URL'],
    ])('omits an explicitly requested %s origin', (_name, url) => {
      const result = serializeError({ name: 'AxiosError', message: 'failed', config: { url } }, { includeOrigin: true });

      expect(result).not.toHaveProperty('origin');
    });
  });

  describe('stack policy', () => {
    it('omits stacks by default', () => {
      expect(serializeError(new Error('failure'))).not.toHaveProperty('stack');
    });

    it('includes a sanitized bounded stack only when explicitly requested', () => {
      const error = new Error('failure');
      Object.defineProperty(error, 'stack', {
        value: `Error: failure\nAuthorization: Bearer ${SYNTHETIC_SECRET}\n${'f'.repeat(5_000)}`,
      });

      const result = serializeError(error, { includeStack: true });

      expect(result.stack).toContain('Error: failure\\nAuthorization: [REDACTED]');
      expect(result.stack).not.toContain('\n');
      expect(Array.from(result.stack ?? '')).toHaveLength(4_096);
      expect(result.stack?.endsWith(TRUNCATION_MARKER)).toBe(true);
      expect(result.truncated).toBe(true);
      expectNoSecret(result);
    });

    it('ignores accessor-backed and non-boolean serializer options', () => {
      const stackGetter = jest.fn(() => true);
      const options = { includeOrigin: 'true' } as unknown as { includeStack?: boolean; includeOrigin?: boolean };
      Object.defineProperty(options, 'includeStack', { get: stackGetter });

      const result = serializeError(new Error('failure'), options);

      expect(stackGetter).not.toHaveBeenCalled();
      expect(result).not.toHaveProperty('stack');
      expect(result).not.toHaveProperty('origin');
    });
  });

  describe('sanitization and redaction', () => {
    it.each([
      `Bearer ${SYNTHETIC_SECRET}`,
      `Authorization: Basic ${SYNTHETIC_SECRET}`,
      `Cookie: session=${SYNTHETIC_SECRET}; preference=dark`,
      `Set-Cookie: session=${SYNTHETIC_SECRET}; HttpOnly`,
      `api_key=${SYNTHETIC_SECRET}`,
      `password=${SYNTHETIC_SECRET}`,
      `client_secret=${SYNTHETIC_SECRET}`,
      `access_token=${SYNTHETIC_SECRET}`,
      `refresh-token=${SYNTHETIC_SECRET}`,
      `https://user:${SYNTHETIC_SECRET}@example.test/private`,
      `mongodb://user:${SYNTHETIC_SECRET}@db.example.test/database`,
      `Server=db.example.test;User Id=service;Password=${SYNTHETIC_SECRET}`,
      `https://example.test/path?access_token=${SYNTHETIC_SECRET}&page=1`,
      `eyJhbGciOiJIUzI1NiJ9.${SYNTHETIC_SECRET.replaceAll('-', '_')}.c2lnbmF0dXJlMTIzNDU2`,
    ])('redacts supported credential pattern %#', (message) => {
      const result = serializeError(new Error(message));

      expectNoSecret(result);
      expect(result.message).toContain('[REDACTED]');
    });

    it('sanitizes every extracted string field', () => {
      const error = new Error(`message password=${SYNTHETIC_SECRET}`) as Error & {
        code: string;
        method: string;
      };
      error.name = `Name api_key=${SYNTHETIC_SECRET}`;
      error.code = `Code access_token=${SYNTHETIC_SECRET}`;
      error.method = 'post';
      Object.defineProperty(error, 'stack', { value: `Stack\nBearer ${SYNTHETIC_SECRET}` });

      const result = serializeError(error, { includeStack: true });

      expectNoSecret(result);
      expect(result.name).toContain('[REDACTED]');
      expect(result.message).toContain('[REDACTED]');
      expect(result.code).toContain('[REDACTED]');
      expect(result.stack).toContain('[REDACTED]');
    });

    it('neutralizes multiline, Unicode line separators, ANSI, and controls', () => {
      const result = serializeError(new Error('first\r\nsecond\u2028third\u2029\u001b[31mred\u0000'));

      expect(result.message).toBe('first\\nsecond\\nthird\\n\\u001b[31mred\\u0000');
      expect(
        ['\r', '\n', '\u2028', '\u2029', String.fromCharCode(27), String.fromCharCode(0)].some((character) =>
          result.message.includes(character),
        ),
      ).toBe(false);
    });

    it('redacts a credential whose value crosses the raw scan boundary before output truncation', () => {
      const message = `${'x'.repeat(980)} client_secret=${SYNTHETIC_SECRET}${'z'.repeat(5_000)}`;

      const result = serializeError(new Error(message));

      expect(result.message).toContain('[REDACTED]');
      expect(result.message.endsWith(TRUNCATION_MARKER)).toBe(true);
      expectNoSecret(result);
    });

    it('conservatively discards a clipped malformed credential-bearing URL authority', () => {
      const message = `https://user:${SYNTHETIC_SECRET}${'x'.repeat(5_000)}`;

      const result = serializeError(new Error(message));

      expect(result.message).toContain('https://[REDACTED]');
      expectNoSecret(result);
    });

    it.each([
      `https://example.test/path?access%5Ftoken=${SYNTHETIC_SECRET}`,
      `https://example.test/path?%61ccess%5ftoken%3D${SYNTHETIC_SECRET}`,
      `CLIENT%2dSECRET%3a${SYNTHETIC_SECRET}`,
      `password%3D${SYNTHETIC_SECRET}`,
      `api%5fkey%3d${SYNTHETIC_SECRET}`,
    ])('redacts percent-encoded credential keys and assignment separators %#', (message) => {
      const result = serializeError(new Error(message));

      expect(result.message).toContain('[REDACTED]');
      expectNoSecret(result);
    });

    it.each([
      `https://user:${SYNTHETIC_SECRET}%40example.test/private`,
      `https://user%3A${SYNTHETIC_SECRET}%40example.test/private`,
      `mongodb://user%3a${SYNTHETIC_SECRET}%40db.example.test/database`,
    ])('conservatively redacts an ambiguous encoded user-information separator %#', (message) => {
      const result = serializeError(new Error(message));

      expect(result.message).toContain('://[REDACTED]');
      expectNoSecret(result);
    });

    it('redacts an encoded credential before clipping input at the scan boundary', () => {
      const message = `${'x'.repeat(980)}?access%5Ftoken=${SYNTHETIC_SECRET}${'z'.repeat(5_000)}`;

      const result = serializeError(new Error(message));

      expect(result.message).toContain('[REDACTED]');
      expect(result.message.endsWith(TRUNCATION_MARKER)).toBe(true);
      expectNoSecret(result);
    });

    it('bounds repeated encoded credential candidates and redaction expansion', () => {
      const message = `access%5Ftoken%3D${SYNTHETIC_SECRET}&`.repeat(1_000);

      const result = serializeError(new Error(message));

      expect(Array.from(result.message)).toHaveLength(1_024);
      expect(Buffer.byteLength(json(result), 'utf8')).toBeLessThanOrEqual(8_192);
      expect(result.truncated).toBe(true);
      expectNoSecret(result);
    });

    it('handles long adversarial regex input within deterministic output bounds', () => {
      const message = `${'a.'.repeat(8_000)} api_key=${SYNTHETIC_SECRET}`;

      const result = serializeError(new Error(message));

      expect(Array.from(result.message).length).toBeLessThanOrEqual(1_024);
      expect(Buffer.byteLength(json(result), 'utf8')).toBeLessThanOrEqual(8_192);
    });

    it('replaces malformed isolated surrogate code units', () => {
      const result = serializeError(new Error(`before\ud800middle\udc00after`));

      expect(result.message).toBe('before\ufffdmiddle\ufffdafter');
      expect(result.message).not.toMatch(/[\ud800-\udfff]/u);
    });
  });

  describe('nested errors and work bounds', () => {
    it('includes causes through depth three and marks depth four as truncated', () => {
      const errors = Array.from({ length: 5 }, (_, index) => new Error(`level-${index}`));
      Object.defineProperty(errors[0], 'cause', { value: errors[1] });
      Object.defineProperty(errors[1], 'cause', { value: errors[2] });
      Object.defineProperty(errors[2], 'cause', { value: errors[3] });
      Object.defineProperty(errors[3], 'cause', { value: errors[4] });

      const result = serializeError(errors[0]);

      expect(result.cause?.cause?.cause).toMatchObject({ name: 'Error', message: 'level-3' });
      expect(result.cause?.cause?.cause?.cause).toEqual({
        name: 'TruncatedError',
        message: '[Nested error omitted: limit reached]',
        truncated: true,
      });
      expect(result.truncated).toBe(true);
    });

    it('serializes at most five AggregateError members', () => {
      const result = serializeError(new AggregateError(Array.from({ length: 8 }, (_, index) => new Error(`${index}`)), 'many'));

      expect(result.errors).toHaveLength(5);
      expect(result.errors?.map(({ message }) => message)).toEqual(['0', '1', '2', '3', '4']);
      expect(result.truncated).toBe(true);
    });

    it('does not invoke array accessors or traverse sparse aggregate holes', () => {
      const getter = jest.fn(() => new Error('must not run'));
      const errors = new Array(3);
      errors[0] = new Error('first');
      Object.defineProperty(errors, '1', { get: getter, configurable: true });
      const aggregate = new AggregateError([], 'sparse') as AggregateError & { errors: unknown[] };
      Object.defineProperty(aggregate, 'errors', { value: errors });

      const result = serializeError(aggregate);

      expect(getter).not.toHaveBeenCalled();
      expect(result.errors).toEqual([
        { name: 'Error', message: 'first' },
        { name: 'UnavailableError', message: '[Aggregate member unavailable]', truncated: true },
        { name: 'UnavailableError', message: '[Aggregate member unavailable]', truncated: true },
      ]);
    });

    it('marks an ancestor-path cycle without treating repeated siblings as circular', () => {
      const shared = new Error('shared');
      const cyclic = new Error('cyclic');
      Object.defineProperty(cyclic, 'cause', { value: cyclic });

      const repeated = serializeError(new AggregateError([shared, shared], 'repeated'));
      const cycle = serializeError(cyclic);

      expect(repeated.errors).toEqual([
        { name: 'Error', message: 'shared' },
        { name: 'Error', message: 'shared' },
      ]);
      expect(cycle.cause).toEqual({
        name: 'CircularError',
        message: '[Circular error reference]',
        circular: true,
      });
    });

    it('limits the total number of processed nodes', () => {
      let inspectedNodes = 0;
      const tree = (depth: number): AggregateError => {
        const target = new AggregateError(
          depth ? Array.from({ length: 5 }, () => tree(depth - 1)) : Array.from({ length: 5 }, () => new Error('leaf')),
          `depth-${depth}`,
        );
        return new Proxy(target, {
          getOwnPropertyDescriptor(object, key) {
            if (key === 'name') inspectedNodes++;
            return Reflect.getOwnPropertyDescriptor(object, key);
          },
        });
      };

      const result = serializeError(tree(4));

      expect(inspectedNodes).toBeLessThanOrEqual(32);
      expect(json(result)).toContain('TruncatedError');
      expect(result.truncated).toBe(true);
    });

    it('bounds prototype and descriptor inspection', () => {
      let descriptorReads = 0;
      let prototypeReads = 0;
      let prototype: object | null = { name: 'TooDeep' };
      for (let index = 0; index < 20; index++) prototype = Object.create(prototype);
      const target = Object.create(prototype);
      Object.defineProperty(target, 'message', { value: 'bounded' });
      const proxy = new Proxy(target, {
        getOwnPropertyDescriptor(object, key) {
          descriptorReads++;
          return Reflect.getOwnPropertyDescriptor(object, key);
        },
        getPrototypeOf(object) {
          prototypeReads++;
          return Reflect.getPrototypeOf(object);
        },
      });

      const result = serializeError(proxy);

      expect(result.name).toBe('Error');
      expect(result.truncated).toBe(true);
      expect(descriptorReads).toBeLessThanOrEqual(20);
      expect(prototypeReads).toBeLessThanOrEqual(4);
    });

    it('shares the 512 descriptor-read budget between options and input inspection', () => {
      let descriptorReads = 0;
      const handler: ProxyHandler<object> = {
        getOwnPropertyDescriptor(target, key) {
          descriptorReads++;
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
      };
      const wrap = <T extends object>(value: T): T => new Proxy(value, handler) as T;
      const createPrototype = (): object => {
        let prototype: object = { name: 'DeepError' };
        for (let index = 0; index < 4; index++) {
          prototype = wrap(Object.create(prototype) as object);
        }
        return prototype;
      };
      const createTree = (depth: number): object => {
        const error = Object.create(createPrototype()) as object;
        Object.defineProperty(error, 'message', { value: 'node' });
        const members = depth
          ? Array.from({ length: 5 }, () => createTree(depth - 1))
          : Array.from({ length: 5 }, () => {
              const leaf = Object.create(createPrototype()) as object;
              Object.defineProperty(leaf, 'message', { value: 'leaf' });
              return wrap(leaf);
            });
        Object.defineProperty(error, 'errors', { value: wrap(members) });
        return wrap(error);
      };
      const options = wrap({ includeStack: true, includeOrigin: true });

      const result = serializeError(createTree(3), options);

      expect(descriptorReads).toBeLessThanOrEqual(512);
      expect(result.truncated).toBe(true);
    });
  });

  describe('hostile objects and immutability', () => {
    it('does not invoke getters, conversion methods, or iterators', () => {
      const getter = jest.fn(() => SYNTHETIC_SECRET);
      const toJSON = jest.fn(() => ({ secret: SYNTHETIC_SECRET }));
      const toString = jest.fn(() => SYNTHETIC_SECRET);
      const valueOf = jest.fn(() => SYNTHETIC_SECRET);
      const iterator = jest.fn(function* () {
        yield new Error(SYNTHETIC_SECRET);
      });
      const input = { toJSON, toString, valueOf, [Symbol.iterator]: iterator };
      Object.defineProperty(input, 'message', { get: getter });

      const result = serializeError(input);

      expect(result).toEqual({ name: 'UnknownError', message: 'Unknown thrown object' });
      expect(getter).not.toHaveBeenCalled();
      expect(toJSON).not.toHaveBeenCalled();
      expect(toString).not.toHaveBeenCalled();
      expect(valueOf).not.toHaveBeenCalled();
      expect(iterator).not.toHaveBeenCalled();
    });

    it('returns the deterministic safe fallback for throwing and revoked proxies', () => {
      const throwing = new Proxy({}, {
        getOwnPropertyDescriptor() {
          throw new Error('trap failed');
        },
      });
      const { proxy, revoke } = Proxy.revocable({}, {});
      revoke();

      expect(serializeError(throwing)).toEqual({
        name: 'SerializationError',
        message: 'Unable to serialize error safely',
        truncated: true,
      });
      expect(serializeError(proxy)).toEqual({
        name: 'SerializationError',
        message: 'Unable to serialize error safely',
        truncated: true,
      });
    });

    it('does not admit prototype-pollution keys to output', () => {
      const input = { name: 'Error', message: 'safe' };
      Object.defineProperty(input, '__proto__', { enumerable: true, value: { polluted: true } });
      Object.defineProperty(input, 'constructor', { enumerable: true, value: { prototype: { polluted: true } } });

      const result = serializeError(input);

      expect(Object.prototype.hasOwnProperty.call(result, '__proto__')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(result, 'constructor')).toBe(false);
      expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    });

    it('does not mutate the original error, cause, or aggregate array', () => {
      const cause = new Error('cause');
      const member = new Error('member');
      const members = [member];
      const error = new AggregateError(members, 'aggregate', { cause });
      const errorDescriptors = Object.getOwnPropertyDescriptors(error);
      const causeDescriptors = Object.getOwnPropertyDescriptors(cause);
      const memberDescriptors = Object.getOwnPropertyDescriptors(member);
      const membersSnapshot = [...members];

      serializeError(error, { includeStack: true });

      expect(Object.getOwnPropertyDescriptors(error)).toEqual(errorDescriptors);
      expect(Object.getOwnPropertyDescriptors(cause)).toEqual(causeDescriptors);
      expect(Object.getOwnPropertyDescriptors(member)).toEqual(memberDescriptors);
      expect(members).toEqual(membersSnapshot);
      expect(error.cause).toBe(cause);
      expect(error.errors[0]).toBe(member);
    });
  });

  describe('field and final byte limits', () => {
    it('applies field limits including the truncation marker', () => {
      const error = new Error('m'.repeat(2_000)) as Error & { code: string };
      error.name = 'n'.repeat(300);
      error.code = 'c'.repeat(300);

      const result = serializeError(error);

      expect(Array.from(result.name)).toHaveLength(128);
      expect(Array.from(result.message)).toHaveLength(1_024);
      expect(Array.from(result.code as string)).toHaveLength(128);
      expect(result.name.endsWith(TRUNCATION_MARKER)).toBe(true);
      expect(result.message.endsWith(TRUNCATION_MARKER)).toBe(true);
      expect((result.code as string).endsWith(TRUNCATION_MARKER)).toBe(true);
      expect(result.truncated).toBe(true);
    });

    it('enforces the final UTF-8 byte limit after JSON escaping and markers', () => {
      const member = () => {
        const error = new Error(`\u0001`.repeat(2_000));
        error.stack = `\u001b`.repeat(10_000);
        return error;
      };
      const result = serializeError(new AggregateError(Array.from({ length: 5 }, member), `\u0002`.repeat(2_000)), {
        includeStack: true,
      });

      expect(Buffer.byteLength(json(result), 'utf8')).toBeLessThanOrEqual(8_192);
      expect(result.truncated).toBe(true);
    });

    it('is deterministic for the same bounded input', () => {
      const input = new AggregateError([new Error('one'), new Error('two')], 'aggregate', {
        cause: new Error('cause'),
      });

      expect(serializeError(input, { includeStack: false })).toEqual(serializeError(input, { includeStack: false }));
    });
  });
});
