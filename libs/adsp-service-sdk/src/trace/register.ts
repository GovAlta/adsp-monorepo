// Side effect: imported first by the SDK entry point.
//
// Instrumentations patch a module when it is required, so they have to be enabled before the
// service loads mongoose, pg, redis or amqplib. initializePlatform runs too late for that: those
// modules are top level imports of the service. Services pass OTEL_EXPORTER_OTLP_ENDPOINT as the
// tracing endpoint, so it signals here that tracing will be enabled. initializePlatform then applies
// the per-instrumentation options, or disables everything if tracing is not configured after all.
//
// No tracer provider exists yet. Instrumentations use the API's proxy tracer, so their spans are
// no-ops until initializePlatform registers the provider.
import { configureAutoInstrumentation } from './autoInstrumentation';

if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()) {
  configureAutoInstrumentation();
}
