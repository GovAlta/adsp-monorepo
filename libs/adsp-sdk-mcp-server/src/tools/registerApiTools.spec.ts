import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { ApiSpecsRepository } from '../api-specs/apiSpecsRepository';
import { createMetricsTestKit, MetricsTestKit } from '../fixtures/metricsTestKit';
import { installMetrics } from '../metrics';
import { LinkIndex } from './links';
import { configureLiveToolLimit, withLiveToolPermit } from './liveToolLimit';
import { createApiTools, createEndpointQuery } from './registerApiTools';
import { CallerSignIn, isOfflineTool, ToolCallContext } from './types';

const FIXTURE_ROOT = join(__dirname, '../fixtures/api-specs');

function stubLinks(serviceDocs: string[] = ['services/demo-service.md']): LinkIndex {
  return {
    relatedForDoc: () => ({}),
    relatedForSymbol: () => ({}),
    docsForService: (app) => (app === 'demo-service' ? serviceDocs : []),
    hasDoc: () => true,
    hasServiceApi: () => true,
  };
}

function setup(
  links: LinkIndex = stubLinks(),
  resolveServiceUrl: jest.Mock = jest.fn().mockRejectedValue(new TypeError('fetch failed')),
) {
  const load = jest.fn(() => new ApiSpecsRepository(FIXTURE_ROOT));
  const tools = new Map(createApiTools(load, () => links, resolveServiceUrl).map((tool) => [tool.name, tool]));
  const call = async (name: string, args: Record<string, unknown> = {}, context?: ToolCallContext) => {
    const result = await tools.get(name)!.handler(args, context);
    return { isError: result.isError, text: (result.content[0] as { text: string }).text };
  };
  return { load, call, resolveServiceUrl };
}

describe('API tools', () => {
  it('does not load the specs until a tool is called', async () => {
    const { load, call } = setup();
    expect(load).not.toHaveBeenCalled();

    await call('list_service_apis');

    expect(load).toHaveBeenCalled();
  });

  it('lists service APIs inside results', async () => {
    const { call } = setup();

    expect(JSON.parse((await call('list_service_apis')).text)).toEqual({
      results: [{ service: 'demo-service', urn: 'urn:ads:platform:demo-service', name: 'Demo service', operations: 3 }],
    });
  });

  it('search_service_endpoints returns matching endpoints', async () => {
    const { call } = setup();
    const { results } = JSON.parse((await call('search_service_endpoints', { query: 'send event' })).text);

    expect(results[0]).toMatchObject({ method: 'POST', path: '/demo/v1/events' });
  });

  it("adds the services' docs once at the top level of an endpoint search", async () => {
    const { call } = setup(stubLinks(['services/demo-service.md', 'tutorials/demo.md']));
    const body = JSON.parse((await call('search_service_endpoints', { query: 'demo' })).text);

    expect(body.results.length).toBeGreaterThan(1);
    expect(body.related).toEqual({ docs: ['services/demo-service.md', 'tutorials/demo.md'] });
    expect(body.results.every((result: object) => !('related' in result))).toBe(true);
  });

  it('suggests reading the top endpoint', async () => {
    const { call } = setup();
    const body = JSON.parse((await call('search_service_endpoints', { query: 'send event' })).text);

    expect(body.next.suggested_calls).toEqual([
      {
        tool: 'read_service_endpoint',
        arguments: { service: 'demo-service', method: 'POST', path: '/demo/v1/events' },
        why: "Read the top endpoint's parameters and schemas.",
      },
    ]);
  });

  it('leaves out related when the services have no docs', async () => {
    const { call } = setup(stubLinks([]));
    const body = JSON.parse((await call('search_service_endpoints', { query: 'send event' })).text);

    expect(body).not.toHaveProperty('related');
  });

  it('search_service_endpoints explains a query of only stop words and a query with no match', async () => {
    const { call } = setup();

    expect((await call('search_service_endpoints', { query: 'how do i' })).text).toContain('only common words');
    expect((await call('search_service_endpoints', { query: 'kubernetes' })).text).toBe(
      'No endpoints match "kubernetes". Try other keywords, or call list_service_apis.',
    );
  });

  it('search_service_endpoints rejects an unknown service and names the known ones', async () => {
    const { call } = setup();

    expect(await call('search_service_endpoints', { query: 'file', service: 'nope' })).toEqual({
      isError: true,
      text: 'No service API named "nope". Use an app name or URN from list_service_apis: demo-service.',
    });
  });

  it('read_service_endpoint returns the endpoint', async () => {
    const { call } = setup();
    const endpoint = JSON.parse(
      (
        await call('read_service_endpoint', {
          service: 'urn:ads:platform:demo-service',
          method: 'post',
          path: '/demo/v1/files',
        })
      ).text,
    );

    expect(endpoint).toMatchObject({ service: 'demo-service', method: 'POST', summary: 'Upload a file.' });
  });

  it('adds the service doc and suggests reading it from an endpoint', async () => {
    const { call } = setup();
    const endpoint = JSON.parse(
      (await call('read_service_endpoint', { service: 'demo-service', method: 'POST', path: '/demo/v1/files' })).text,
    );

    expect(endpoint.related).toEqual({ docs: ['services/demo-service.md'] });
    expect(endpoint.next.suggested_calls).toEqual([
      {
        tool: 'read_adsp_doc',
        arguments: { path: 'services/demo-service.md' },
        why: "Read this service's documentation.",
      },
    ]);
  });

  it('keeps the unknown-service and unknown-endpoint errors unchanged', async () => {
    const { call } = setup(stubLinks([]));

    expect(await call('read_service_endpoint', { service: 'nope', method: 'GET', path: '/x' })).toEqual({
      isError: true,
      text: 'No service API named "nope". Use an app name or URN from list_service_apis: demo-service.',
    });
    expect((await call('read_service_endpoint', { service: 'demo-service', method: 'GET', path: '/x' })).isError).toBe(
      true,
    );
  });

  it('read_service_endpoint lists the service endpoints when the path is wrong', async () => {
    const { call } = setup();

    expect(
      await call('read_service_endpoint', { service: 'demo-service', method: 'GET', path: '/demo/v1/nope' }),
    ).toEqual({
      isError: true,
      text: 'demo-service has no GET /demo/v1/nope. Its endpoints: GET /demo/v1/files, POST /demo/v1/files, POST /demo/v1/events.',
    });
  });
});

describe('read_service_endpoint url', () => {
  const READ = { service: 'demo-service', method: 'POST', path: '/demo/v1/files' };
  let kit: MetricsTestKit;
  let uninstall: () => void;

  beforeEach(() => {
    kit = createMetricsTestKit();
    ({ uninstall } = installMetrics(kit.provider));
  });

  afterEach(async () => {
    uninstall();
    await kit.shutdown();
    configureLiveToolLimit({ maxConcurrent: 8, waitMs: 1000 });
  });

  const upstreamErrors = () =>
    kit.points('mcp.live_tool.upstream.errors').map(({ attributes, value }) => ({ attributes, value }));

  it("adds the endpoint's full URL from the service's directory entry", async () => {
    const { call, resolveServiceUrl } = setup(
      stubLinks(),
      jest.fn().mockResolvedValue('https://demo-service.example.test/'),
    );
    const caller = { directoryServiceUrl: 'https://directory.example.test' } as CallerSignIn;

    const endpoint = JSON.parse((await call('read_service_endpoint', READ, { caller })).text);

    expect(endpoint).toMatchObject({ path: '/demo/v1/files', url: 'https://demo-service.example.test/demo/v1/files' });
    expect(resolveServiceUrl).toHaveBeenCalledWith('urn:ads:platform:demo-service', { caller });
  });

  it('leaves the URL out, still answers and counts the upstream error when the lookup fails', async () => {
    const { call } = setup();

    const result = await call('read_service_endpoint', READ);
    await kit.collect();

    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.text)).not.toHaveProperty('url');
    expect(JSON.parse(result.text)).toMatchObject({ method: 'POST', path: '/demo/v1/files' });
    expect(upstreamErrors()).toEqual([
      { attributes: { 'mcp.tool.name': 'read_service_endpoint', 'error.type': 'network' }, value: 1 },
    ]);
  });

  it('answers from the spec without the URL when the live-tool cap is full', async () => {
    const { call, resolveServiceUrl } = setup(stubLinks(), jest.fn().mockResolvedValue('https://demo.example.test'));
    configureLiveToolLimit({ maxConcurrent: 1, waitMs: 0 });
    let release!: () => void;
    const held = withLiveToolPermit(() => new Promise((resolve) => (release = () => resolve({ content: [] }))));

    const result = await call('read_service_endpoint', READ);
    release();
    await held;

    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.text)).not.toHaveProperty('url');
    expect(resolveServiceUrl).not.toHaveBeenCalled();
  });

  it('never looks up a URL for an unknown service or endpoint', async () => {
    const { call, resolveServiceUrl } = setup();

    await call('read_service_endpoint', { service: 'nope', method: 'GET', path: '/x' });
    await call('read_service_endpoint', { service: 'demo-service', method: 'GET', path: '/x' });

    expect(resolveServiceUrl).not.toHaveBeenCalled();
  });

  it('keeps the other API tools offline', () => {
    const tools = createApiTools(jest.fn(), jest.fn(), jest.fn());

    expect(tools.filter((tool) => !isOfflineTool(tool)).map(({ name }) => name)).toEqual(['read_service_endpoint']);
  });
});

describe('createEndpointQuery', () => {
  let emptyRoot: string;

  beforeAll(() => {
    emptyRoot = mkdtempSync(join(tmpdir(), 'api-specs-'));
    const service = { app: 'empty-service', urn: 'urn:ads:platform:empty-service', name: 'Empty service' };
    writeFileSync(join(emptyRoot, 'index.json'), JSON.stringify([{ ...service, operations: 0, file: 'empty.json' }]));
    writeFileSync(join(emptyRoot, 'empty.json'), JSON.stringify({ openapi: '3.0.0', paths: {} }));
  });

  afterAll(() => rmSync(emptyRoot, { recursive: true, force: true }));

  const endpointQuery = createEndpointQuery(() => new ApiSpecsRepository(FIXTURE_ROOT));

  it('does not load the specs until asked', () => {
    const load = jest.fn(() => new ApiSpecsRepository(FIXTURE_ROOT));
    createEndpointQuery(load);

    expect(load).not.toHaveBeenCalled();
  });

  it('keeps a query that finds endpoints', () => {
    expect(endpointQuery('demo-service', 'send event')).toBe('send event');
  });

  it("falls back to the service's name when the query finds nothing or has only common words", async () => {
    const { call } = setup();

    expect(endpointQuery('demo-service', 'kubernetes')).toBe('Demo service');
    expect(endpointQuery('demo-service', 'how do i')).toBe('Demo service');
    const body = JSON.parse(
      (await call('search_service_endpoints', { query: 'Demo service', service: 'demo-service' })).text,
    );
    expect(body.results.length).toBeGreaterThan(0);
  });

  it('gives nothing when even the service name finds nothing, or the service is unknown', () => {
    expect(createEndpointQuery(() => new ApiSpecsRepository(emptyRoot))('empty-service', 'kubernetes')).toBeUndefined();
    expect(endpointQuery('nope', 'send event')).toBeUndefined();
  });
});
