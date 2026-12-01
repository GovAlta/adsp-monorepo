import { trace as otelTrace, TraceFlags } from '@opentelemetry/api';
import { AxiosError } from 'axios';
import { runInNewContext } from 'vm';
import type { Logger } from 'winston';
import * as winston from 'winston';
import TransportStream = require('winston-transport');
import * as errorSerializer from './errorSerializer';
import { safeErrorFormat } from './errorFormat';
import { addTraceFormat } from './logger';

const SERVICE = 'urn:ads:platform:safe-error-format-test';
const TENANT_ID = 'urn:ads:platform:tenant-service:v2:/tenants/test';
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
const SYNTHETIC_SECRET = 'synthetic-secret-sentinel-5808';
const IDENTIFIABLE_SECRET_FRAGMENT = 'secret-sentinel-5808';
const ANSI_PATTERN = `${String.fromCharCode(27)}\\[[0-9;]*m`;
const ANSI = new RegExp(ANSI_PATTERN, 'g');
const MESSAGE = Symbol.for('message');
const LEVEL = Symbol.for('level');
const SPLAT = Symbol.for('splat');

interface CapturedLogger {
  logger: Logger;
  info: Array<Record<PropertyKey, unknown>>;
  output: string[];
}

const activeLoggers: Logger[] = [];

class CaptureTransport extends TransportStream {
  constructor(
    private readonly info: Array<Record<PropertyKey, unknown>>,
    private readonly output: string[],
  ) {
    super();
  }

  log(info: Record<PropertyKey, unknown>, callback: () => void): void {
    this.info.push(info);
    this.output.push(info[MESSAGE] as string);
    callback();
  }
}

function createCapturedLogger(): CapturedLogger {
  const info: Array<Record<PropertyKey, unknown>> = [];
  const output: string[] = [];
  const logger = winston.createLogger({
    level: 'silly',
    format: winston.format.combine(
      safeErrorFormat(),
      addTraceFormat(),
      winston.format.timestamp(),
      winston.format.colorize(),
      winston.format.simple(),
    ),
    defaultMeta: { service: SERVICE },
    transports: [new CaptureTransport(info, output)],
  });
  activeLoggers.push(logger);
  return { logger, info, output };
}

function stripAnsi(value: string): string {
  return value.replace(ANSI, '');
}

function readMetadata(line: string, message: string): Record<string, unknown> {
  const plain = stripAnsi(line);
  const marker = `: ${message} `;
  const start = plain.indexOf(marker);

  expect(start).toBeGreaterThanOrEqual(0);
  return JSON.parse(plain.slice(start + marker.length));
}

function expectNoSecret(output: string): void {
  expect(output).not.toContain(SYNTHETIC_SECRET);
  expect(output).not.toContain(IDENTIFIABLE_SECRET_FRAGMENT);
}

function expectNoSupportedRawReference(info: Record<PropertyKey, unknown>, error: Error): void {
  expect(info.error).not.toBe(error);
  const splat = (info[SPLAT] ?? []) as unknown[];
  expect(splat).not.toContain(error);
  expect(splat).not.toContainEqual(expect.objectContaining({ error }));
}

async function flushLogs(): Promise<void> {
  await Promise.resolve();
}

afterEach(() => {
  jest.restoreAllMocks();
  activeLoggers.splice(0).forEach((logger) => logger.close());
});

describe('safeErrorFormat', () => {
  it.each([
    ['error', (logger: Logger, error: Error) => logger.error('Operation failed.', { error })],
    ['warn', (logger: Logger, error: Error) => logger.warn('Operation failed.', { error })],
    ['log', (logger: Logger, error: Error) => logger.log('error', 'Operation failed.', { error })],
  ])('renders a safe structured native Error for logger.%s', async (level, log) => {
    const { logger, info, output } = createCapturedLogger();
    const error = new Error(`password=${SYNTHETIC_SECRET}`);

    log(logger, error);
    await flushLogs();

    const metadata = readMetadata(output[0], 'Operation failed.');
    expect(metadata.error).toEqual({ name: 'Error', message: 'password=[REDACTED]' });
    expect(stripAnsi(output[0])).toMatch(new RegExp(`^${level === 'warn' ? 'warn' : 'error'}: Operation failed\\.`));
    expect(info[0][LEVEL]).toBe(level === 'warn' ? 'warn' : 'error');
    expectNoSupportedRawReference(info[0], error);
    expectNoSecret(output[0]);
  });

  it('supports custom and cross-realm Error instances without accepting lookalike objects', async () => {
    class CustomError extends Error {}
    const crossRealmError = runInNewContext(`new Error('cross-realm password=${SYNTHETIC_SECRET}')`) as Error;
    const { logger, output } = createCapturedLogger();

    logger.error('custom', { error: new CustomError(`Bearer ${SYNTHETIC_SECRET}`) });
    logger.error('cross-realm', { error: crossRealmError });
    logger.error('lookalike', { error: { name: 'Error', message: 'ordinary business object' } });
    await flushLogs();

    expect(readMetadata(output[0], 'custom').error).toEqual({ name: 'Error', message: '[REDACTED]' });
    expect(readMetadata(output[1], 'cross-realm').error).toEqual({
      name: 'Error',
      message: 'cross-realm password=[REDACTED]',
    });
    expect(readMetadata(output[2], 'lookalike').error).toEqual({
      name: 'Error',
      message: 'ordinary business object',
    });
    expectNoSecret(output[0]);
    expectNoSecret(output[1]);
  });

  it('renders a bounded allowlisted AxiosError without request credentials', async () => {
    const error = new AxiosError(
      `Request failed with bearer ${SYNTHETIC_SECRET}`,
      'ERR_BAD_RESPONSE',
      {
        method: 'post',
        url: `https://user:${SYNTHETIC_SECRET}@api.example.test/private`,
        headers: { Authorization: `Bearer ${SYNTHETIC_SECRET}` },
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
    const toJSON = jest.spyOn(error, 'toJSON');
    const { logger, output } = createCapturedLogger();

    logger.error('HTTP request failed.', { error });
    await flushLogs();

    expect(readMetadata(output[0], 'HTTP request failed.').error).toEqual({
      code: 'ERR_BAD_RESPONSE',
      message: 'Request failed with [REDACTED]',
      method: 'POST',
      name: 'AxiosError',
      status: 503,
    });
    expect(toJSON).not.toHaveBeenCalled();
    expectNoSecret(output[0]);
  });

  it('safely renders Error cause and AggregateError members', async () => {
    const cause = new Error(`client_secret=${SYNTHETIC_SECRET}`);
    const aggregate = new AggregateError(
      [new Error(`Bearer ${SYNTHETIC_SECRET}`), new TypeError(`password=${SYNTHETIC_SECRET}`)],
      'aggregate failure',
      { cause },
    );
    const { logger, output } = createCapturedLogger();

    logger.error('Aggregate operation failed.', { error: aggregate });
    await flushLogs();

    expect(readMetadata(output[0], 'Aggregate operation failed.').error).toMatchObject({
      name: 'AggregateError',
      message: 'aggregate failure',
      cause: { name: 'Error', message: 'client_secret=[REDACTED]' },
      errors: [
        { name: 'Error', message: '[REDACTED]' },
        { name: 'TypeError', message: 'password=[REDACTED]' },
      ],
    });
    expectNoSecret(output[0]);
  });

  it('normalizes supported child logger metadata and preserves operational fields', async () => {
    const { logger, info, output } = createCapturedLogger();
    const child = logger.child({ tenant: 'test-tenant', tenantId: TENANT_ID, context: 'Worker' });
    const error = new Error(`api_key=${SYNTHETIC_SECRET}`);

    child.error('Child operation failed.', { error, operation: 'retry', attempt: 2 });
    await flushLogs();

    const metadata = readMetadata(output[0], 'Child operation failed.');
    expect(metadata).toMatchObject({
      service: SERVICE,
      tenant: 'test-tenant',
      tenantId: TENANT_ID,
      context: 'Worker',
      operation: 'retry',
      attempt: 2,
      error: { name: 'Error', message: 'api_key=[REDACTED]' },
    });
    expect(new Date(metadata.timestamp as string).toISOString()).toBe(metadata.timestamp);
    expectNoSupportedRawReference(info[0], error);
    expectNoSecret(output[0]);
  });

  it.each([
    ['string', 'business-error'],
    ['number', 42],
    ['null', null],
    ['undefined', undefined],
    ['plain object', { code: 'BUSINESS_RULE', retryable: false }],
  ])('preserves non-Error metadata named error: %s', async (_name, value) => {
    const { logger, info } = createCapturedLogger();
    const metadata = { error: value, unrelated: 'preserved' };

    logger.error('Business result.', metadata);
    await flushLogs();

    expect(info[0].error).toBe(value);
    expect(info[0].unrelated).toBe('preserved');
    expect((info[0][SPLAT] as unknown[])[0]).toBe(metadata);
  });

  it('does not invoke Error getters or conversion methods', async () => {
    const getter = jest.fn(() => SYNTHETIC_SECRET);
    const toJSON = jest.fn(() => ({ secret: SYNTHETIC_SECRET }));
    const toString = jest.fn(() => SYNTHETIC_SECRET);
    const valueOf = jest.fn(() => SYNTHETIC_SECRET);
    const error = new Error('safe message') as Error & Record<string, unknown>;
    Object.defineProperties(error, {
      code: { get: getter },
      status: { get: getter },
      stack: { get: getter },
      toJSON: { value: toJSON },
      toString: { value: toString },
      valueOf: { value: valueOf },
    });
    const { logger, output } = createCapturedLogger();

    logger.error('Getter test.', { error });
    await flushLogs();

    expect(readMetadata(output[0], 'Getter test.').error).toEqual({ name: 'Error', message: 'safe message' });
    expect(getter).not.toHaveBeenCalled();
    expect(toJSON).not.toHaveBeenCalled();
    expect(toString).not.toHaveBeenCalled();
    expect(valueOf).not.toHaveBeenCalled();
  });

  it('renders safe fallbacks for hostile and revoked proxies reached through a supported Error', async () => {
    const throwing = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error(`descriptor trap ${SYNTHETIC_SECRET}`);
        },
      },
    );
    const revocable = Proxy.revocable({}, {});
    revocable.revoke();
    const error = new AggregateError([throwing, revocable.proxy], 'hostile members');
    const { logger, output } = createCapturedLogger();

    logger.error('Hostile aggregate.', { error });
    await flushLogs();

    expect(readMetadata(output[0], 'Hostile aggregate.').error).toMatchObject({
      errors: [
        { name: 'SerializationError', message: 'Unable to serialize error safely', truncated: true },
        { name: 'SerializationError', message: 'Unable to serialize error safely', truncated: true },
      ],
    });
    expectNoSecret(output[0]);
  });

  it('does not inspect or normalize hostile proxy lookalikes', () => {
    const traps = { descriptor: 0, prototype: 0, get: 0 };
    const hostile = new Proxy(
      {},
      {
        get() {
          traps.get++;
          throw new Error('get trap');
        },
        getOwnPropertyDescriptor() {
          traps.descriptor++;
          throw new Error('descriptor trap');
        },
        getPrototypeOf() {
          traps.prototype++;
          throw new Error('prototype trap');
        },
      },
    );
    const revocable = Proxy.revocable({}, {});
    revocable.revoke();
    const format = safeErrorFormat();
    const hostileInfo = { level: 'error', message: 'hostile', error: hostile };
    const revokedInfo = { level: 'error', message: 'revoked', error: revocable.proxy };

    expect(format.transform(hostileInfo, format.options)).toBe(hostileInfo);
    expect(format.transform(revokedInfo, format.options)).toBe(revokedInfo);
    expect(traps).toEqual({ descriptor: 0, prototype: 0, get: 0 });
  });

  it('uses the serializer fallback when a classified native Error cannot be inspected', async () => {
    const hostilePrototype = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error(`prototype trap ${SYNTHETIC_SECRET}`);
        },
      },
    );
    const error = new Error('unreadable');
    Object.setPrototypeOf(error, hostilePrototype);
    const { logger, output } = createCapturedLogger();

    logger.error('Fallback test.', { error });
    await flushLogs();

    expect(readMetadata(output[0], 'Fallback test.').error).toEqual({
      name: 'SerializationError',
      message: 'Unable to serialize error safely',
      truncated: true,
    });
    expectNoSecret(output[0]);
  });

  it('removes raw SPLAT metadata, clears stale MESSAGE, and preserves unrelated SPLAT arguments', async () => {
    const { logger, info, output } = createCapturedLogger();
    const error = new Error(`password=${SYNTHETIC_SECRET}`);
    const metadata = {
      error,
      context: 'SplatTest',
      [MESSAGE]: `stale ${SYNTHETIC_SECRET}`,
    };

    logger.error('SPLAT test.', metadata, 'unrelated argument');
    await flushLogs();

    expect(info[0][SPLAT]).toEqual(['unrelated argument']);
    expect(info[0][MESSAGE]).toBe(output[0]);
    expect(output[0]).not.toContain('stale');
    expect(readMetadata(output[0], 'SPLAT test.')).toMatchObject({ context: 'SplatTest' });
    expectNoSupportedRawReference(info[0], error);
    expectNoSecret(output[0]);
  });

  it('does not mutate the caller Error or metadata object', async () => {
    const error = new Error('immutable') as Error & { code: string };
    error.code = 'IMMUTABLE';
    const metadata = { error, context: 'Immutable', nested: { retained: true } };
    const errorDescriptors = Object.getOwnPropertyDescriptors(error);
    const metadataDescriptors = Object.getOwnPropertyDescriptors(metadata);
    const { logger } = createCapturedLogger();

    logger.error('Immutability test.', metadata);
    await flushLogs();

    expect(Object.getOwnPropertyDescriptors(error)).toEqual(errorDescriptors);
    expect(Object.getOwnPropertyDescriptors(metadata)).toEqual(metadataDescriptors);
    expect(metadata.error).toBe(error);
    expect(metadata.nested).toEqual({ retained: true });
  });

  it('preserves explicit trace and adds the active trace when absent', async () => {
    jest.spyOn(otelTrace, 'getSpan').mockReturnValue({
      spanContext: () => ({
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        spanId: '00f067aa0ba902b7',
        traceFlags: TraceFlags.SAMPLED,
      }),
    } as never);
    const { logger, output } = createCapturedLogger();

    logger.error('active trace', { error: new Error('active') });
    logger.error('explicit trace', { error: new Error('explicit'), trace: 'caller-trace' });
    await flushLogs();

    expect(readMetadata(output[0], 'active trace')).toMatchObject({ trace: TRACEPARENT });
    expect(readMetadata(output[1], 'explicit trace')).toMatchObject({ trace: 'caller-trace' });
  });

  it('preserves ANSI and plain severity prefixes and both Winston level representations', async () => {
    const { logger, info, output } = createCapturedLogger();

    logger.error('Severity test.', { error: new Error('failure') });
    await flushLogs();

    expect(output[0]).toMatch(new RegExp(`^${ANSI_PATTERN}error${ANSI_PATTERN}: Severity test\\.`));
    expect(stripAnsi(output[0])).toMatch(/^error: Severity test\./);
    expect(info[0][LEVEL]).toBe('error');
    expect(stripAnsi(info[0].level as string)).toBe('error');
  });

  it('invokes the serializer once and leaves no duplicate raw Error in supported locations', async () => {
    const serialize = jest.spyOn(errorSerializer, 'serializeError');
    const { logger, info } = createCapturedLogger();
    const error = new Error('one call');

    logger.error('One serialization.', { error });
    await flushLogs();

    expect(serialize).toHaveBeenCalledTimes(1);
    expectNoSupportedRawReference(info[0], error);
  });

  it('preserves the serializer 8,192-byte per-Error limit', async () => {
    const members = Array.from({ length: 5 }, () => {
      const error = new Error(`password=${SYNTHETIC_SECRET} ${'m'.repeat(2_000)}`);
      error.stack = 's'.repeat(10_000);
      return error;
    });
    const { logger, info, output } = createCapturedLogger();

    logger.error('Large aggregate.', { error: new AggregateError(members, 'a'.repeat(2_000)) });
    await flushLogs();

    expect(Buffer.byteLength(JSON.stringify(info[0].error), 'utf8')).toBeLessThanOrEqual(8_192);
    expect(info[0].error).toMatchObject({ truncated: true });
    expectNoSecret(output[0]);
  });

  it('is a strict no-op for unrelated entries, including SPLAT and stale MESSAGE', () => {
    const format = safeErrorFormat();
    const splat = ['value'];
    const info = {
      level: 'info',
      message: 'unrelated',
      error: 'business-error',
      [LEVEL]: 'info',
      [SPLAT]: splat,
      [MESSAGE]: 'existing rendered content',
    };

    const result = format.transform(info, format.options);

    expect(result).toBe(info);
    expect(info[SPLAT]).toBe(splat);
    expect(info[MESSAGE]).toBe('existing rendered content');
  });

  it('fails closed for a nonstandard non-array SPLAT value', () => {
    const format = safeErrorFormat();
    const error = new Error('unsupported SPLAT');
    const info = {
      level: 'error',
      message: 'unsupported',
      error,
      [LEVEL]: 'error',
      [SPLAT]: { error },
      [MESSAGE]: 'existing rendered content',
    };

    const result = format.transform(info, format.options);

    expect(result).toBe(info);
    expect(info.error).toBe(error);
    expect(info[SPLAT].error).toBe(error);
    expect(info[MESSAGE]).toBe('existing rendered content');
  });
});
