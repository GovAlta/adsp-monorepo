import { createRequire } from 'module';
import { join } from 'path';
import type { Instrumentation } from '@opentelemetry/instrumentation';
import { AmqplibInstrumentation } from '@opentelemetry/instrumentation-amqplib';
import { ExpressInstrumentation, ExpressLayerType } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { MongooseInstrumentation } from '@opentelemetry/instrumentation-mongoose';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { RedisInstrumentation } from '@opentelemetry/instrumentation-redis';
import { createHttpInstrumentationConfig } from './httpInstrumentation';

export const AUTO_INSTRUMENTATIONS = ['http', 'express', 'mongoose', 'pg', 'redis', 'amqplib'] as const;

export type AutoInstrumentationName = (typeof AUTO_INSTRUMENTATIONS)[number];

/**
 * Auto-instrumentations to turn off. All are on by default; set one to false to opt out.
 */
export type AutoInstrumentationOptions = Partial<Record<AutoInstrumentationName, boolean>>;

/**
 * Comma separated instrumentation names to leave unpatched, e.g. `redis,express`. Unlike the
 * initializePlatform option, this takes effect before any module is patched.
 */
export const DISABLED_INSTRUMENTATIONS_ENV = 'OTEL_NODE_DISABLED_INSTRUMENTATIONS';

// Instances start disabled, so constructing one does not patch anything. Database spans need a
// parent: without one, connection pool and startup chatter would each start a new trace.
const factories: Record<AutoInstrumentationName, () => Instrumentation> = {
  http: () => new HttpInstrumentation(createHttpInstrumentationConfig()),
  // Only request handler spans: a span per middleware and router would multiply the span count of
  // every request for little insight.
  express: () =>
    new ExpressInstrumentation({
      enabled: false,
      ignoreLayersType: [ExpressLayerType.MIDDLEWARE, ExpressLayerType.ROUTER],
    }),
  mongoose: () =>
    new MongooseInstrumentation({
      enabled: false,
      requireParentSpan: true,
      // Skip serializing statements that StatementRedactionSpanProcessor would remove anyway.
      dbStatementSerializer: () => undefined,
    }),
  pg: () => new PgInstrumentation({ enabled: false, requireParentSpan: true }),
  redis: () =>
    new RedisInstrumentation({ enabled: false, requireParentSpan: true, dbStatementSerializer: () => undefined }),
  amqplib: () => new AmqplibInstrumentation({ enabled: false }),
};

const instrumentations = new Map<AutoInstrumentationName, Instrumentation>();

function getDisabledByEnvironment(): Set<string> {
  return new Set(
    (process.env[DISABLED_INSTRUMENTATIONS_ENV] || '')
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter((name) => !!name),
  );
}

function isEnabled(name: AutoInstrumentationName, options: boolean | AutoInstrumentationOptions, disabled: Set<string>) {
  if (options === false || disabled.has(name)) {
    return false;
  }
  return options === true || options[name] !== false;
}

function getInstrumentation(name: AutoInstrumentationName): Instrumentation {
  let instrumentation = instrumentations.get(name);
  if (!instrumentation) {
    instrumentation = factories[name]();
    instrumentations.set(name, instrumentation);
  }
  return instrumentation;
}

// Modules services usually load before the SDK: core modules are loaded by almost everything, and
// express tends to be the first import of main.ts.
const PRELOADED_MODULES: Partial<Record<AutoInstrumentationName, string[]>> = {
  http: ['http', 'https'],
  express: ['express'],
};

/**
 * An instrumentation patches a module when it is required after the instrumentation is enabled.
 * Require the usually preloaded modules again so the already loaded module objects get patched.
 * Resolved from the working directory, which is where the service's node_modules are.
 */
function patchPreloadedModules(enabled: AutoInstrumentationName[]) {
  const nodeRequire = createRequire(join(process.cwd(), 'index.js'));
  for (const name of enabled.flatMap((instrumentation) => PRELOADED_MODULES[instrumentation] ?? [])) {
    try {
      nodeRequire(name);
    } catch (err) {
      // Not installed for this service means there is nothing to patch; anything else is a real failure.
      if ((err as NodeJS.ErrnoException).code !== 'MODULE_NOT_FOUND') {
        throw err;
      }
    }
  }
}

/**
 * Enable the auto-instrumentations that are not opted out, and disable the rest.
 *
 * Safe to call more than once; instrumentations are created once and toggled after that.
 * @returns Names of the enabled instrumentations.
 */
export function configureAutoInstrumentation(
  options: boolean | AutoInstrumentationOptions = true,
): AutoInstrumentationName[] {
  const disabled = getDisabledByEnvironment();
  const enabled: AutoInstrumentationName[] = [];

  for (const name of AUTO_INSTRUMENTATIONS) {
    if (isEnabled(name, options, disabled)) {
      getInstrumentation(name).enable();
      enabled.push(name);
    } else {
      instrumentations.get(name)?.disable();
    }
  }

  patchPreloadedModules(enabled);

  return enabled;
}

/**
 * Disable all auto-instrumentations, restoring the patched modules.
 */
export function disableAutoInstrumentation(): void {
  instrumentations.forEach((instrumentation) => instrumentation.disable());
}
