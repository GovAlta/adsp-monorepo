jest.mock('@abgov/adsp-cli', () => ({
  ...jest.requireActual('@abgov/adsp-cli'),
  getAccessToken: jest.fn(),
  getDirectoryServiceUrl: jest.fn(),
  getStatus: jest.fn(),
}));

import { getAccessToken, getDirectoryServiceUrl, getStatus } from '@abgov/adsp-cli';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createMetricsTestKit, MetricsTestKit } from '../fixtures/metricsTestKit';
import { installMetrics } from '../metrics';
import { configureLiveToolLimit, isBusyResult, withLiveToolPermit } from './liveToolLimit';
import { createResolveServiceUrlTools } from './registerResolveServiceUrlTool';
import { CallerSignIn, LIVE_TOOL_ANNOTATIONS } from './types';

const mockGetAccessToken = getAccessToken as jest.Mock;
const mockGetDirectoryServiceUrl = getDirectoryServiceUrl as jest.Mock;
const mockGetStatus = getStatus as jest.Mock;

const [tool] = createResolveServiceUrlTools();

const CLI_DIRECTORY = 'https://directory.cli.test';
const ENTRIES = [
  { urn: 'urn:ads:platform:tenant-service:v2', url: 'https://tenant.example.test/api/tenant/v2' },
  { urn: 'urn:ads:platform:file-service', url: 'https://file.example.test' },
  { urn: 'urn:ads:platform:file-service:v1', url: 'https://file.example.test/file/v1' },
];

function textOf(result: CallToolResult): string {
  return (result.content[0] as { type: 'text'; text: string }).text;
}

function hostedCaller(): jest.Mocked<CallerSignIn> {
  return {
    directoryServiceUrl: 'https://directory.hosted.test',
    getCoreToken: jest.fn(),
    findCoreToken: jest.fn(),
    forgetCoreToken: jest.fn(),
    getTenantToken: jest.fn(),
    forgetTenantToken: jest.fn(),
  };
}

let fetchSpy: jest.SpyInstance;
let kit: MetricsTestKit;
let uninstall: () => void;
const savedDirectoryUrl = process.env.ADSP_DIRECTORY_SERVICE_URL;

beforeEach(() => {
  delete process.env.ADSP_DIRECTORY_SERVICE_URL;
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async () => Response.json(ENTRIES));
  mockGetDirectoryServiceUrl.mockReturnValue(CLI_DIRECTORY);
  mockGetStatus.mockReturnValue({ authenticated: false, env: 'dev', envSource: 'env' });
  kit = createMetricsTestKit();
  ({ uninstall } = installMetrics(kit.provider));
});

afterEach(async () => {
  uninstall();
  await kit.shutdown();
  fetchSpy.mockRestore();
  jest.resetAllMocks();
  configureLiveToolLimit({ maxConcurrent: 8, waitMs: 1000 });
  if (savedDirectoryUrl === undefined) {
    delete process.env.ADSP_DIRECTORY_SERVICE_URL;
  } else {
    process.env.ADSP_DIRECTORY_SERVICE_URL = savedDirectoryUrl;
  }
});

async function upstreamErrors() {
  await kit.collect();
  return kit.points('mcp.live_tool.upstream.errors').map(({ attributes, value }) => ({ attributes, value }));
}

function fetchedUrls(): string[] {
  return fetchSpy.mock.calls.map(([url]) => String(url));
}

describe('resolve_service_url', () => {
  it('is a live read-only tool that needs no sign-in', () => {
    expect(tool).toMatchObject({ kind: 'live', name: 'resolve_service_url', annotations: LIVE_TOOL_ANNOTATIONS });
    expect(tool.description).toContain('Needs no sign-in');
    expect(tool.description).not.toContain('adsp-cli login');
    expect(tool.inputSchema.required).toBeUndefined();
  });

  it('resolves a service URN', async () => {
    const result = await tool.handler({ urn: 'urn:ads:platform:file-service' });

    expect(JSON.parse(textOf(result))).toEqual({
      urn: 'urn:ads:platform:file-service',
      url: 'https://file.example.test',
      directory: { url: CLI_DIRECTORY, source: 'ADSP_ENV=dev' },
    });
    expect(fetchedUrls()).toEqual([`${CLI_DIRECTORY}/directory/v2/namespaces/platform/entries`]);
  });

  it('resolves an API URN, ignoring case and surrounding spaces', async () => {
    const result = await tool.handler({ urn: ' URN:ADS:PLATFORM:TENANT-SERVICE:V2 ' });

    expect(JSON.parse(textOf(result))).toMatchObject({
      urn: 'urn:ads:platform:tenant-service:v2',
      url: 'https://tenant.example.test/api/tenant/v2',
    });
  });

  it('lists every platform entry, sorted by URN, without a urn', async () => {
    const result = await tool.handler({});

    expect(JSON.parse(textOf(result))).toEqual({
      results: [
        { urn: 'urn:ads:platform:file-service', url: 'https://file.example.test' },
        { urn: 'urn:ads:platform:file-service:v1', url: 'https://file.example.test/file/v1' },
        { urn: 'urn:ads:platform:tenant-service:v2', url: 'https://tenant.example.test/api/tenant/v2' },
      ],
      directory: { url: CLI_DIRECTORY, source: 'ADSP_ENV=dev' },
    });
  });

  it.each([
    ['urn:ads:autotest:my-service', 'tenant namespace "autotest"'],
    ['urn:ads:autotest:my-service:v1', 'tenant namespace "autotest"'],
    ['file-service', 'is not a platform service URN'],
    ['urn:ads:platform:file-service:v1:/files', 'is not a platform service URN'],
  ])('refuses %s without calling the directory', async (urn, message) => {
    const result = await tool.handler({ urn });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(message);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await upstreamErrors()).toEqual([]);
  });

  it('names an unknown URN, points at list_service_apis and counts it as not_in_directory', async () => {
    const result = await tool.handler({ urn: 'urn:ads:platform:no-such-service' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('urn:ads:platform:no-such-service is not in the directory at');
    expect(textOf(result)).toContain(CLI_DIRECTORY);
    expect(textOf(result)).toContain('Tell the user that, and that list_service_apis');
    expect(await upstreamErrors()).toEqual([
      { attributes: { 'mcp.tool.name': 'resolve_service_url', 'error.type': 'not_in_directory' }, value: 1 },
    ]);
  });

  it('reports an unreachable directory and counts it as network', async () => {
    fetchSpy.mockRejectedValue(new TypeError('fetch failed'));

    const result = await tool.handler({ urn: 'urn:ads:platform:file-service' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(`Could not reach the directory at ${CLI_DIRECTORY}`);
    expect(await upstreamErrors()).toEqual([
      { attributes: { 'mcp.tool.name': 'resolve_service_url', 'error.type': 'network' }, value: 1 },
    ]);
  });

  it('reports a directory error status and counts it as http_5xx', async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 503 }));

    const result = await tool.handler({});

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('(503)');
    expect(await upstreamErrors()).toEqual([
      { attributes: { 'mcp.tool.name': 'resolve_service_url', 'error.type': 'http_5xx' }, value: 1 },
    ]);
  });

  it('only reads: every request is a GET', async () => {
    await tool.handler({});
    await tool.handler({ urn: 'urn:ads:platform:file-service' });

    expect(fetchSpy.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET', 'GET']);
  });

  describe('over stdio', () => {
    it.each([
      [{ env: 'dev', envSource: 'env' }, 'ADSP_ENV=dev'],
      [{ env: 'test', envSource: 'config' }, 'the environment from `adsp login --env` (test)'],
      [{ env: 'prod', envSource: 'default' }, 'the prod default (no ADSP_ENV or `adsp login --env`)'],
    ])('says where the environment %p came from', async (status, source) => {
      mockGetStatus.mockReturnValue({ authenticated: false, ...status });

      const { directory } = JSON.parse(textOf(await tool.handler({})));

      expect(directory).toEqual({ url: CLI_DIRECTORY, source });
    });

    it('names ADSP_DIRECTORY_SERVICE_URL when it overrides the environment', async () => {
      process.env.ADSP_DIRECTORY_SERVICE_URL = CLI_DIRECTORY;

      const { directory } = JSON.parse(textOf(await tool.handler({})));

      expect(directory).toEqual({ url: CLI_DIRECTORY, source: 'ADSP_DIRECTORY_SERVICE_URL' });
    });

    it('never asks for a login token', async () => {
      await tool.handler({});

      expect(mockGetAccessToken).not.toHaveBeenCalled();
    });
  });

  describe('over HTTP', () => {
    it("uses the instance's directory, never the CLI environment or any token", async () => {
      const caller = hostedCaller();

      const result = await tool.handler({ urn: 'urn:ads:platform:file-service' }, { caller });

      expect(JSON.parse(textOf(result)).directory).toEqual({
        url: 'https://directory.hosted.test',
        source: "the server's ADSP_DIRECTORY_SERVICE_URL",
      });
      expect(fetchedUrls()).toEqual(['https://directory.hosted.test/directory/v2/namespaces/platform/entries']);
      expect(mockGetDirectoryServiceUrl).not.toHaveBeenCalled();
      expect(mockGetStatus).not.toHaveBeenCalled();
      expect(mockGetAccessToken).not.toHaveBeenCalled();
      expect(caller.getCoreToken).not.toHaveBeenCalled();
      expect(caller.getTenantToken).not.toHaveBeenCalled();
    });
  });

  it('answers busy without calling the directory when the live-tool cap is full', async () => {
    configureLiveToolLimit({ maxConcurrent: 1, waitMs: 0 });
    let release!: () => void;
    const held = withLiveToolPermit(() => new Promise((resolve) => (release = () => resolve({ content: [] }))));

    const result = await tool.handler({});
    release();
    await held;

    expect(isBusyResult(result)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('answers cancelled without calling the directory when the client already went away', async () => {
    const abort = new AbortController();
    abort.abort();

    const result = await tool.handler({}, { signal: abort.signal });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Cancelled');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
