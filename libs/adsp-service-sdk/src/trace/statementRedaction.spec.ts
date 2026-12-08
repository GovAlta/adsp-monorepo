import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { StatementRedactionSpanProcessor } from './statementRedaction';

describe('StatementRedactionSpanProcessor', () => {
  const exporter = new InMemorySpanExporter();
  const tracer = new BasicTracerProvider({
    spanProcessors: [new StatementRedactionSpanProcessor(), new SimpleSpanProcessor(exporter)],
  }).getTracer('test');

  beforeEach(() => {
    exporter.reset();
  });

  it('removes database statements before the span is exported', () => {
    const span = tracer.startSpan('pg.query:SELECT adsp', {
      attributes: {
        'db.system.name': 'postgresql',
        'db.query.text': "select * from tasks where assigned_to = 'jane.doe@gov.ab.ca'",
      },
    });
    span.setAttribute('db.statement', '{"condition":{"email":"jane.doe@gov.ab.ca"}}');
    span.end();

    const [exported] = exporter.getFinishedSpans();
    expect(exported.attributes).toEqual({ 'db.system.name': 'postgresql' });
  });

  it('leaves spans without a statement unchanged', () => {
    const span = tracer.startSpan('GET /form/v1/forms/:id', { attributes: { 'http.route': '/form/v1/forms/:id' } });
    span.end();

    const [exported] = exporter.getFinishedSpans();
    expect(exported.attributes).toEqual({ 'http.route': '/form/v1/forms/:id' });
  });
});
