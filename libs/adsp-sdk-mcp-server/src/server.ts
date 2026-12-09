import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  CallToolResult,
  ListToolsRequestSchema,
  UrlElicitationRequiredError,
} from '@modelcontextprotocol/sdk/types.js';
import { join, resolve } from 'path';
import { performance } from 'perf_hooks';
import { ApiSpecsRepository, readApiServiceIndex } from './api-specs/apiSpecsRepository';
import { loadCapabilityCatalog } from './capabilities/catalog';
import { DocsRepository } from './docs/docsRepository';
import { SDK_REFERENCE } from './sdk-reference/reference';
import { HTTP_INSTRUCTIONS, STDIO_INSTRUCTIONS } from './instructions';
import { getMetrics, ToolErrorType } from './metrics';
import { CoreEmailUnverifiedError, NotATenantRealmError, type ServerSignIn } from './signIn/serverSignIn';
import type { CreationConfirmations } from './tenants/creationConfirmations';
import { buildLinkIndex } from './tools/links';
import { createApiTools, createEndpointQuery } from './tools/registerApiTools';
import { createAppQuickstartTool } from './tools/registerAppQuickstartTool';
import { createConfigurationSchemaTools } from './tools/registerConfigurationSchemaTool';
import { createCreateTenantTools } from './tools/registerCreateTenantTool';
import { createDiagnoseTool } from './tools/registerDiagnoseTool';
import { isBusyResult } from './tools/liveToolLimit';
import { createDocsTools } from './tools/registerDocsTools';
import { createFindServicesTool } from './tools/registerFindServicesTool';
import { createListMyTenantsTools } from './tools/registerListMyTenantsTool';
import { createQuickstartTool } from './tools/registerQuickstartTool';
import { createResolveServiceUrlTools } from './tools/registerResolveServiceUrlTool';
import { createServiceRolesTools } from './tools/registerServiceRolesTool';
import { createSdkTools } from './tools/registerSdkTools';
import { createServerInfoTool } from './tools/registerServerInfoTool';
import { resolveServiceUrl } from './tools/serviceDirectory';
import { CallerSignIn, LiveToolDefinition, McpTransportKind, ToolDefinition } from './tools/types';
import { readPackageVersion } from './version';

export interface HostedAuthOptions {
  directoryServiceUrl: string;
  coreRealm: string;
  /** The client the server signs callers in to the core realm with. */
  serverClientId: string;
  /** The client the server signs callers in to a tenant realm with. */
  tenantClientId: string;
  signIn: ServerSignIn;
  /** Where create_tenant's confirmations live, and the page they link to. */
  tenantCreation: { confirmations: CreationConfirmations; confirmUrl: string; environment: string };
}

export interface CreateAdspMcpServerOptions {
  /** Root directory of bundled ADSP docs. Defaults to the assets copied alongside the built package. */
  docsRoot?: string;
  /** Root directory of bundled OpenAPI specs. Defaults to the assets copied alongside the built package. */
  apiSpecsRoot?: string;
  /**
   * Hosted (HTTP) mode: each request's verified caller, never their token, reaches the tools, which call ADSP with
   * the server's own sign-in for that caller and never with the CLI login.
   */
  hostedAuth?: HostedAuthOptions;
  /** The capability catalog find_adsp_services ranks. Defaults to the one bundled with the package. */
  capabilitiesPath?: string;
}

export interface AdspMcpTools {
  tools: (ToolDefinition | LiveToolDefinition)[];
  toolsByName: Map<string, ToolDefinition | LiveToolDefinition>;
}

// Compiled output places this file under dist/.../src/, while the docs asset copy lands one level up at dist/.../assets/docs.
const DEFAULT_DOCS_ROOT = join(__dirname, '..', 'assets', 'docs');
const DEFAULT_API_SPECS_ROOT = join(__dirname, '..', 'assets', 'api-specs');
// Generated into the library's own assets/ folder, so this resolves from source as well as from the build.
const DEFAULT_CAPABILITIES_PATH = join(__dirname, '..', 'assets', 'capabilities.json');

const toolsByRoots = new Map<string, AdspMcpTools>();

function lazy<T>(create: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= create());
}

export function loadAdspMcpTools(options: CreateAdspMcpServerOptions = {}): AdspMcpTools {
  const transport: McpTransportKind = options.hostedAuth ? 'http' : 'stdio';
  const docsRoot = resolve(options.docsRoot ?? DEFAULT_DOCS_ROOT);
  const apiSpecsRoot = resolve(options.apiSpecsRoot ?? DEFAULT_API_SPECS_ROOT);
  const capabilitiesPath = resolve(options.capabilitiesPath ?? DEFAULT_CAPABILITIES_PATH);
  const cacheKey = `${transport}\0${docsRoot}\0${apiSpecsRoot}\0${capabilitiesPath}`;
  const cached = toolsByRoots.get(cacheKey);
  if (cached) {
    return cached;
  }

  const started = performance.now();
  const docs = new DocsRepository(docsRoot);
  const apis = lazy(() => new ApiSpecsRepository(apiSpecsRoot));
  const endpointQuery = createEndpointQuery(apis);
  const links = lazy(() =>
    buildLinkIndex({ docs, sdkSymbols: SDK_REFERENCE, apiServices: () => readApiServiceIndex(apiSpecsRoot) }),
  );

  const tools = [
    ...createFindServicesTool(
      lazy(() => loadCapabilityCatalog(capabilitiesPath)),
      links,
      endpointQuery,
    ),
    ...createDocsTools(docs, links, endpointQuery),
    ...createSdkTools(links),
    ...createQuickstartTool(),
    ...(transport === 'http' ? [...createListMyTenantsTools(), ...createCreateTenantTools()] : []),
    ...createAppQuickstartTool(),
    ...createDiagnoseTool(apis),
    ...createServiceRolesTools(transport),
    ...createConfigurationSchemaTools(transport),
    ...createServerInfoTool(docs),
    ...createApiTools(apis, links, resolveServiceUrl),
    ...createResolveServiceUrlTools(),
  ];
  const loaded = { tools, toolsByName: new Map(tools.map((tool) => [tool.name, tool])) };
  toolsByRoots.set(cacheKey, loaded);
  getMetrics().recordDocsIndexBuild(secondsSince(started));
  return loaded;
}

function createCaller(hostedAuth: HostedAuthOptions, callerSub: string): CallerSignIn {
  const { directoryServiceUrl, coreRealm, serverClientId, tenantClientId, signIn, tenantCreation } = hostedAuth;
  const getCoreToken = () => signIn.getToken({ callerSub, realm: coreRealm, clientId: serverClientId });
  const { confirmations, confirmUrl, environment } = tenantCreation;
  const coreTokenRequest = { callerSub, realm: coreRealm, clientId: serverClientId };
  return {
    directoryServiceUrl,
    getCoreToken: () => signIn.getToken(coreTokenRequest),
    findCoreToken: () => signIn.findToken(coreTokenRequest),
    forgetCoreToken: () => signIn.forget(callerSub, coreRealm),
    async getTenantToken(realm) {
      if (realm === coreRealm) {
        throw new NotATenantRealmError(realm);
      }
      const { email, emailVerified } = await getCoreToken();
      if (!email || !emailVerified) {
        throw new CoreEmailUnverifiedError();
      }
      return signIn.getToken({ callerSub, realm, clientId: tenantClientId, tenant: { email } });
    },
    async forgetTenantToken(realm) {
      if (realm !== coreRealm) {
        await signIn.forget(callerSub, realm);
      }
    },
    tenantCreation: {
      environment,
      openConfirmation: async (name) => {
        const { state, elicitationId } = await confirmations.open(callerSub, name);
        return { url: `${confirmUrl}?state=${state}`, elicitationId };
      },
      findCreated: (name) => confirmations.findCreated(callerSub, name),
      forgetCreated: (name) => confirmations.forgetCreated(callerSub, name),
    },
  };
}

export function createAdspMcpServer(options: CreateAdspMcpServerOptions = {}): Server {
  const { tools, toolsByName } = loadAdspMcpTools(options);

  // Deliberately using the low-level Server (McpServer is recommended for typical cases) rather than an oversight:
  // this workspace hoists multiple physical copies of zod (root zod@3.x plus nested zod@4.x/3.x under unrelated
  // deps like @mastra/schema-compat). McpServer.registerTool's zod-compat generics reconcile our zod against the
  // SDK's internally-typed zod/v3, and across mismatched physical copies that blows up ("Type instantiation is
  // excessively deep", or a concrete structural mismatch under strict mode). A root-level zod version override
  // would fix it but risks changing runtime behavior for unrelated consumers (e.g. agent-service's Mastra agent
  // config). Server + setRequestHandler avoids the SDK's zod-compat generics entirely; tools validate their own
  // args with zod as a plain value (see tools/*.ts), never passing a schema through the SDK's type machinery.
  const server = new Server(
    { name: 'adsp-sdk-mcp-server', version: readPackageVersion() },
    {
      capabilities: { tools: {} },
      instructions: options.hostedAuth ? HTTP_INSTRUCTIONS : STDIO_INSTRUCTIONS,
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      ...('outputSchema' in tool && tool.outputSchema && { outputSchema: tool.outputSchema }),
      annotations: tool.annotations,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const started = performance.now();
    const tool = toolsByName.get(request.params.name);
    if (!tool) {
      // The label is fixed so client-supplied names can't create new metric series.
      getMetrics().recordToolCall('unknown', secondsSince(started), 'unknown_tool');
      return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${request.params.name}` }] };
    }

    let caller: CallerSignIn | undefined;
    if (options.hostedAuth) {
      const callerSub = extra.authInfo?.extra?.['sub'];
      // Refused rather than falling through, so a hosted server never acts with its own CLI login.
      if (typeof callerSub !== 'string' || !callerSub) {
        getMetrics().recordToolCall(tool.name, secondsSince(started), 'tool_error');
        return {
          isError: true,
          content: [{ type: 'text', text: 'Sign-in required. Sign in through your AI client.' }],
        };
      }
      caller = createCaller(options.hostedAuth, callerSub);
    }

    try {
      // clean-code-ignore: 2.18 — ToolDefinition.handler is documented (tools/types.ts) as a pure, side-effect-free lookup.
      const result = await tool.handler(request.params.arguments ?? {}, { signal: extra.signal, caller });
      getMetrics().recordToolCall(tool.name, secondsSince(started), toolErrorType(result));
      return result;
    } catch (err) {
      // Rethrown either way: the SDK answers a sign-in prompt with JSON-RPC error -32042 and its sign-in URL.
      const errorType = err instanceof UrlElicitationRequiredError ? 'sign_in_required' : 'exception';
      getMetrics().recordToolCall(tool.name, secondsSince(started), errorType);
      throw err;
    }
  });

  return server;
}

function toolErrorType(result: CallToolResult): ToolErrorType | undefined {
  if (isBusyResult(result)) {
    return 'busy';
  }
  return result.isError ? 'tool_error' : undefined;
}

function secondsSince(started: number): number {
  return (performance.now() - started) / 1000;
}
