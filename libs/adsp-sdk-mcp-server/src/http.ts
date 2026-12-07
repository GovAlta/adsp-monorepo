import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import * as express from 'express';
import { createServer, Server as HttpServer } from 'http';
import { performance } from 'perf_hooks';
import {
  createAuthMiddleware,
  createOfflineAuthMiddleware,
  createProtectedResourceMetadataHandler,
  createTokenVerifier,
  issuerFor,
} from './auth';
import { HostedMcpServerConfig, readHostedConfig } from './config';
import { createCorsAndOriginGuard, createInFlightGate, createRateLimit } from './guards';
import { createLifecycle, ServerLifecycle } from './lifecycle';
import { bucketMcpMethod, getMetrics } from './metrics';
import { Semaphore } from './semaphore';
import { createAdspMcpServer, CreateAdspMcpServerOptions, HostedAuthOptions, loadAdspMcpTools } from './server';
import { createSignInCompletions, SignInCompletions } from './signIn/completions';
import { createOAuthRouter } from './signIn/oauthRoutes';
import { createServerSignIn } from './signIn/serverSignIn';
import { createMemorySignInStore, SignInStore } from './signIn/store';
import { createConfirmationRoutes } from './tenants/confirmationRoutes';
import { createCreationConfirmations } from './tenants/creationConfirmations';
import { createTenantServiceClient } from './tenants/tenantService';
import { configureLiveToolLimit } from './tools/liveToolLimit';

const MAX_REQUEST_BODY_BYTES = 1024 * 1024;

export interface McpHttpAppOptions extends Omit<CreateAdspMcpServerOptions, 'hostedAuth'> {
  /** Defaults to `readHostedConfig()` over the .env file, then `process.env`. */
  config?: HostedMcpServerConfig;
  /** Drives `/ready`; shutdown flips it. */
  lifecycle?: ServerLifecycle;
  /** Where sign-in state lives. Defaults to this process's memory; the hosted server passes the configured one. */
  signInStore?: SignInStore;
}

function createStatelessPostHandler(options: CreateAdspMcpServerOptions): express.RequestHandler {
  return async (req, res) => {
    const started = performance.now();
    const metrics = getMetrics();
    let method = 'unparsed';
    let messagesSeen = 0;

    const server = createAdspMcpServer(options);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
    });
    // Registered before handling starts so a client that disconnects mid-request still releases both.
    res.on('close', () => {
      transport.close();
      server.close();
      // Node leaves statusCode at 200 when the client goes away before a response is written.
      const outcome = res.writableFinished ? res.statusCode : 'aborted';
      metrics.recordRequest(method, outcome, (performance.now() - started) / 1000);
    });

    try {
      await server.connect(transport);
      const deliver = transport.onmessage;
      // The transport parses the body itself, so the JSON-RPC method is only visible as messages arrive.
      transport.onmessage = (message, extra) => {
        messagesSeen += 1;
        method = messagesSeen > 1 ? 'batch' : bucketMcpMethod(message);
        deliver?.(message, extra);
      };
      await transport.handleRequest(req, res);
    } catch (err) {
      console.error('[adsp-sdk-mcp-server] Failed to handle MCP request:', err);
      sendInternalError(res);
    }
  };
}

function sendInternalError(res: express.Response): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
}

function methodNotAllowed(_req: express.Request, res: express.Response): void {
  res
    .status(405)
    .set('Allow', 'GET, POST')
    .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
}

/** The stream only carries sign-in completions, so VS Code can retry the tool call that asked the caller to sign in. */
function createEventStreamHandler(completions: SignInCompletions): express.RequestHandler {
  return (req, res) => {
    if (!req.accepts('text/event-stream')) {
      res
        .status(406)
        .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Client must accept text/event-stream.' }, id: null });
      return;
    }
    const sub = (req as express.Request & { auth?: AuthInfo }).auth?.extra?.['sub'];
    if (typeof sub !== 'string' || !sub) {
      methodNotAllowed(req, res);
      return;
    }
    completions.subscribe(sub, res);
  };
}

export function createMcpHttpApp({
  config = readHostedConfig(),
  lifecycle = createLifecycle(),
  signInStore = createMemorySignInStore(),
  ...serverOptions
}: McpHttpAppOptions = {}): express.Express {
  const {
    publicUrl,
    accessServiceUrl,
    directoryServiceUrl,
    coreRealm,
    mcpClientId,
    serverClientId,
    tenantClientId,
    environmentName,
  } = config.auth;
  const verifier = createTokenVerifier({ accessServiceUrl });
  // In this process only: a sign-in finished on another replica doesn't reach streams held here.
  const completions = createSignInCompletions({ isDraining: () => lifecycle.draining });
  const signIn = createServerSignIn({
    accessServiceUrl,
    publicUrl,
    verifier,
    store: signInStore,
    onSignedIn: completions.notify,
  });
  // Same store as sign-in, so a confirmation opened on one replica is used on another.
  const confirmations = createCreationConfirmations({ store: signInStore, environment: environmentName });
  const confirmationRoutes = createConfirmationRoutes({
    confirmations,
    signIn,
    tenants: createTenantServiceClient(directoryServiceUrl),
    notify: completions.notify,
    coreRealm,
    serverClientId,
    publicUrl,
  });
  const hostedAuth: HostedAuthOptions = {
    directoryServiceUrl,
    coreRealm,
    serverClientId,
    tenantClientId,
    signIn,
    tenantCreation: { confirmations, confirmUrl: `${publicUrl}/tenants/confirm`, environment: environmentName },
  };
  loadAdspMcpTools({ ...serverOptions, hostedAuth });
  configureLiveToolLimit({ maxConcurrent: config.liveToolMaxConcurrent, waitMs: config.inFlightWaitMs });

  // No express.json(): the transport reads the body so parse and size errors come back as JSON-RPC.
  const app = express();
  app.set('trust proxy', config.trustedProxy);

  app.use((_req, res, next) => {
    // Decided when the head is written, not on arrival, so a request already running when draining starts also tells
    // its client not to reuse a socket that is about to close.
    const writeHead = res.writeHead;
    res.writeHead = function (this: express.Response, ...args: Parameters<typeof writeHead>) {
      if (lifecycle.draining && !this.headersSent) {
        this.setHeader('Connection', 'close');
      }
      return writeHead.apply(this, args);
    } as typeof res.writeHead;
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // The server listens only after the docs index is built, so this also fails while the index is loading.
  app.get('/ready', (_req, res) => {
    if (lifecycle.draining) {
      res.status(503).json({ status: 'draining' });
      return;
    }
    res.json({ status: 'ready' });
  });

  const corsAndOrigin = createCorsAndOriginGuard(config.corsOrigins);
  // Shared by /mcp and the browser sign-in routes.
  const rateLimit = createRateLimit(config.rateLimitPerMinute);
  const resource = `${publicUrl}/mcp`;
  const metadataPath = '/.well-known/oauth-protected-resource/mcp';

  if (config.offlineMode) {
    console.error('[adsp-sdk-mcp-server] MCP_OFFLINE_MODE=true: POST /mcp skips sign-in. Local development only.');
  }
  const authenticate = config.offlineMode
    ? createOfflineAuthMiddleware({ realm: coreRealm, clientId: mcpClientId })
    : createAuthMiddleware({
        verifier,
        realm: coreRealm,
        resourceMetadataUrl: `${publicUrl}${metadataPath}`,
        verifyOptions: { audience: resource, clientId: mcpClientId },
      });

  app.use('/mcp', corsAndOrigin);
  app.post(
    '/mcp',
    rateLimit,
    // Before the gate, so requests without a valid token never hold an in-flight slot.
    authenticate,
    createInFlightGate(new Semaphore(config.maxInFlight, { maxWaiters: config.maxInFlight }), config.inFlightWaitMs),
    createStatelessPostHandler({ ...serverOptions, hostedAuth }),
  );
  // No in-flight gate: the stream stays open, so it would hold a slot for as long as the client is connected.
  app.get('/mcp', rateLimit, authenticate, createEventStreamHandler(completions));
  app.delete('/mcp', methodNotAllowed);

  app.use(metadataPath, corsAndOrigin);
  app.get(
    metadataPath,
    createProtectedResourceMetadataHandler({ resource, authorizationServer: issuerFor(accessServiceUrl, coreRealm) }),
  );

  // Top-level browser navigations, so neither CORS nor a bearer token applies.
  app.use(
    '/oauth',
    rateLimit,
    createOAuthRouter(signIn, { 'tenant-confirmation': confirmationRoutes.showConfirmation }),
  );
  // Browser navigations and the page's own form post: bound to a confirmation by state and form token, not a bearer.
  app.use('/tenants', rateLimit, confirmationRoutes.router);

  return app;
}

export interface McpHttpServerOptions {
  requestTimeoutMs?: number;
  headersTimeoutMs?: number;
  connectionsCheckingIntervalMs?: number;
}

/**
 * The in-flight gate admits a request before its body arrives, so a client that never finishes sending one would hold
 * a slot until Node's 300 s default. These limits only cover receiving the request, not how long a tool call takes.
 */
export function createMcpHttpServer(app: express.Express, options: McpHttpServerOptions = {}): HttpServer {
  return createServer(
    {
      requestTimeout: options.requestTimeoutMs ?? 30_000,
      headersTimeout: options.headersTimeoutMs ?? 20_000,
      connectionsCheckingInterval: options.connectionsCheckingIntervalMs ?? 5_000,
    },
    app,
  );
}
