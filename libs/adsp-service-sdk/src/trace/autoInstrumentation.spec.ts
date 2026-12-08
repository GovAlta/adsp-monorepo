import type * as AutoInstrumentation from './autoInstrumentation';

interface MockInstrumentation {
  config: Record<string, unknown>;
  enable: jest.Mock;
  disable: jest.Mock;
}

const mockInstances: Record<string, MockInstrumentation> = {};

function mockInstrumentationClass(name: string) {
  return jest.fn((config: Record<string, unknown>) => {
    mockInstances[name] = { config, enable: jest.fn(), disable: jest.fn() };
    return mockInstances[name];
  });
}

jest.mock('@opentelemetry/instrumentation-http', () => ({ HttpInstrumentation: mockInstrumentationClass('http') }));
jest.mock('@opentelemetry/instrumentation-express', () => ({
  ExpressInstrumentation: mockInstrumentationClass('express'),
  ExpressLayerType: { MIDDLEWARE: 'middleware', ROUTER: 'router' },
}));
jest.mock('@opentelemetry/instrumentation-mongoose', () => ({
  MongooseInstrumentation: mockInstrumentationClass('mongoose'),
}));
jest.mock('@opentelemetry/instrumentation-pg', () => ({ PgInstrumentation: mockInstrumentationClass('pg') }));
jest.mock('@opentelemetry/instrumentation-redis', () => ({ RedisInstrumentation: mockInstrumentationClass('redis') }));
jest.mock('@opentelemetry/instrumentation-amqplib', () => ({
  AmqplibInstrumentation: mockInstrumentationClass('amqplib'),
}));

const mockNodeRequire = jest.fn();
jest.mock('module', () => ({ createRequire: () => mockNodeRequire }));

describe('autoInstrumentation', () => {
  const allInstrumentations = ['http', 'express', 'mongoose', 'pg', 'redis', 'amqplib'];
  const originalDisabled = process.env.OTEL_NODE_DISABLED_INSTRUMENTATIONS;
  let autoInstrumentation: typeof AutoInstrumentation;

  beforeEach(() => {
    delete process.env.OTEL_NODE_DISABLED_INSTRUMENTATIONS;
    mockNodeRequire.mockReset();
    Object.keys(mockInstances).forEach((name) => delete mockInstances[name]);
    // Fresh module per test: it keeps the created instrumentations in module state.
    jest.isolateModules(() => {
      autoInstrumentation = jest.requireActual('./autoInstrumentation');
    });
  });

  afterAll(() => {
    if (originalDisabled === undefined) {
      delete process.env.OTEL_NODE_DISABLED_INSTRUMENTATIONS;
    } else {
      process.env.OTEL_NODE_DISABLED_INSTRUMENTATIONS = originalDisabled;
    }
  });

  it('enables every instrumentation by default', () => {
    const enabled = autoInstrumentation.configureAutoInstrumentation();

    expect(enabled).toEqual(allInstrumentations);
    allInstrumentations.forEach((name) => expect(mockInstances[name].enable).toHaveBeenCalledTimes(1));
  });

  it('does not patch an instrumentation that is opted out', () => {
    const enabled = autoInstrumentation.configureAutoInstrumentation({ redis: false, express: false });

    expect(enabled).toEqual(['http', 'mongoose', 'pg', 'amqplib']);
    expect(mockInstances.redis).toBeUndefined();
    expect(mockInstances.express).toBeUndefined();
  });

  it('unpatches an instrumentation enabled on import when initializePlatform opts out of it', () => {
    autoInstrumentation.configureAutoInstrumentation();

    const enabled = autoInstrumentation.configureAutoInstrumentation({ redis: false });

    expect(enabled).not.toContain('redis');
    expect(mockInstances.redis.disable).toHaveBeenCalledTimes(1);
    expect(mockInstances.pg.disable).not.toHaveBeenCalled();
  });

  it('unpatches every instrumentation when auto-instrumentation is turned off', () => {
    autoInstrumentation.configureAutoInstrumentation();

    const enabled = autoInstrumentation.configureAutoInstrumentation(false);

    expect(enabled).toEqual([]);
    allInstrumentations.forEach((name) => expect(mockInstances[name].disable).toHaveBeenCalledTimes(1));
  });

  it('skips instrumentations listed in OTEL_NODE_DISABLED_INSTRUMENTATIONS', () => {
    process.env.OTEL_NODE_DISABLED_INSTRUMENTATIONS = 'redis, Express';

    const enabled = autoInstrumentation.configureAutoInstrumentation();

    expect(enabled).toEqual(['http', 'mongoose', 'pg', 'amqplib']);
  });

  it('unpatches every enabled instrumentation on disable', () => {
    autoInstrumentation.configureAutoInstrumentation({ amqplib: false });

    autoInstrumentation.disableAutoInstrumentation();

    ['http', 'express', 'mongoose', 'pg', 'redis'].forEach((name) =>
      expect(mockInstances[name].disable).toHaveBeenCalledTimes(1),
    );
  });

  // Services import express, and with it http, before the SDK; re-requiring patches the loaded modules.
  it('requires already loaded http and express again so they get patched', () => {
    autoInstrumentation.configureAutoInstrumentation();

    expect(mockNodeRequire.mock.calls.map(([name]) => name)).toEqual(['http', 'https', 'express']);
  });

  it('does not require modules of an opted out instrumentation', () => {
    autoInstrumentation.configureAutoInstrumentation({ express: false });

    expect(mockNodeRequire).not.toHaveBeenCalledWith('express');
  });

  it('tolerates a service without express installed', () => {
    mockNodeRequire.mockImplementation((name: string) => {
      if (name === 'express') {
        throw Object.assign(new Error(`Cannot find module '${name}'`), { code: 'MODULE_NOT_FOUND' });
      }
    });

    expect(() => autoInstrumentation.configureAutoInstrumentation()).not.toThrow();
  });

  it('surfaces a module that fails to load for another reason', () => {
    mockNodeRequire.mockImplementation(() => {
      throw new SyntaxError('Unexpected token');
    });

    expect(() => autoInstrumentation.configureAutoInstrumentation()).toThrow(SyntaxError);
  });
});
