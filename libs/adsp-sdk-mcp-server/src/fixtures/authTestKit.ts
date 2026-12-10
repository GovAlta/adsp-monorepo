import { createHash, createHmac, generateKeyPairSync, randomBytes } from 'crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { sign, SignOptions } from 'jsonwebtoken';
import type { AddressInfo, Socket } from 'net';
import type { HostedAuthConfig } from '../config';

export const TEST_KID = 'test-key';
export const TEST_PUBLIC_URL = 'https://mcp.example.test';
export const TEST_RESOURCE = `${TEST_PUBLIC_URL}/mcp`;
export const TEST_CORE_REALM = 'core';
export const TEST_MCP_CLIENT_ID = 'urn:ads:platform:adsp-mcp';
export const TEST_SERVER_CLIENT_ID = 'urn:ads:platform:adsp-mcp-server';
export const TEST_TENANT_CLIENT_ID = 'urn:ads:platform:adsp-mcp';
export const TENANT_SERVICE_AUDIENCE = 'urn:ads:platform:tenant-service';

export type RealmMode = 'ok' | 'missing' | 'down' | 'hang';

export interface IssuedCodeOptions {
  /** Claims of the token the code is exchanged for; `azp` defaults to the client that redeems it. */
  claims?: Record<string, unknown>;
  /** Claims of the tokens a refresh issues, such as after a role is revoked; defaults to `claims`. */
  refreshClaims?: Record<string, unknown>;
  accessExpiresIn?: number;
  refreshExpiresIn?: number;
  /** The `scope` of the token response, such as `openid offline_access`; absent by default. */
  scope?: string;
}

export interface AuthTestKit {
  accessServiceUrl: string;
  publicKeyPem: string;
  issuer(realm: string): string;
  /** RS256 token from the developer's MCP client for `realm`; claims and options override the defaults. */
  sign(realm: string, claims?: Record<string, unknown>, options?: SignOptions): string;
  /** Unsigned or HMAC-signed tokens for algorithm-confusion tests. */
  forge(realm: string, alg: 'none' | 'HS256-with-public-key'): string;
  setMode(realm: string, mode: RealmMode): void;
  fetchCount(realm?: string): number;
  /** What Keycloak does after the browser sign-in: a single-use code bound to the PKCE challenge. */
  issueCode(realm: string, codeChallenge: string, options?: IssuedCodeOptions): string;
  /** Form bodies the token endpoint received, oldest first. */
  tokenRequests(): URLSearchParams[];
  /** Form bodies the revocation endpoint received, oldest first. A revoked refresh token stops working. */
  revokeRequests(): URLSearchParams[];
  /** `down` makes the token endpoint answer 500. */
  setTokenMode(mode: 'ok' | 'down'): void;
  hostedAuth(publicUrl?: string, directoryServiceUrl?: string): HostedAuthConfig;
  close(): Promise<void>;
}

interface Grant extends IssuedCodeOptions {
  realm: string;
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export async function createAuthTestKit(): Promise<AuthTestKit> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: TEST_KID, use: 'sig', alg: 'RS256' };

  const modes = new Map<string, RealmMode>();
  const fetches = new Map<string, number>();
  const sockets = new Set<Socket>();
  const codes = new Map<string, Grant & { codeChallenge: string }>();
  const refreshTokens = new Map<string, Grant & { clientId: string }>();
  const tokenBodies: URLSearchParams[] = [];
  const revokeBodies: URLSearchParams[] = [];
  let tokenMode: 'ok' | 'down' = 'ok';
  let accessServiceUrl = '';
  const issuer = (realm: string) => `${accessServiceUrl}/auth/realms/${realm}`;

  function signToken(realm: string, claims: Record<string, unknown>, options: SignOptions): string {
    return sign(claims, privateKeyPem, { algorithm: 'RS256', keyid: TEST_KID, issuer: issuer(realm), ...options });
  }

  function issueTokens(grant: Grant, clientId: string) {
    const refreshToken = randomBytes(16).toString('hex');
    refreshTokens.set(refreshToken, { ...grant, clientId });
    const accessExpiresIn = grant.accessExpiresIn ?? 300;
    return {
      access_token: signToken(
        grant.realm,
        {
          azp: clientId,
          sub: 'user-1',
          email: 'user-1@example.test',
          email_verified: true,
          scope: 'openid email',
          ...grant.claims,
        },
        { audience: TENANT_SERVICE_AUDIENCE, expiresIn: accessExpiresIn },
      ),
      expires_in: accessExpiresIn,
      refresh_token: refreshToken,
      refresh_expires_in: grant.refreshExpiresIn ?? 1800,
      token_type: 'Bearer',
      ...(grant.scope && { scope: grant.scope }),
    };
  }

  function exchange(realm: string, form: URLSearchParams): object | undefined {
    const clientId = form.get('client_id') ?? '';
    if (form.get('grant_type') === 'authorization_code') {
      const code = form.get('code') ?? '';
      const grant = codes.get(code);
      codes.delete(code);
      const challenge = createHash('sha256')
        .update(form.get('code_verifier') ?? '')
        .digest('base64url');
      return grant?.realm === realm && grant.codeChallenge === challenge ? issueTokens(grant, clientId) : undefined;
    }
    if (form.get('grant_type') === 'refresh_token') {
      // Rotated like Keycloak with revoke-refresh-token on: each refresh token works once.
      const refreshToken = form.get('refresh_token') ?? '';
      const grant = refreshTokens.get(refreshToken);
      refreshTokens.delete(refreshToken);
      return grant?.realm === realm && grant.clientId === clientId
        ? issueTokens({ ...grant, claims: grant.refreshClaims ?? grant.claims }, clientId)
        : undefined;
    }
    return undefined;
  }

  async function handleToken(realm: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const form = await readForm(req);
    tokenBodies.push(form);
    if (tokenMode === 'down') {
      res.writeHead(500).end();
      return;
    }
    const tokens = exchange(realm, form);
    if (!tokens) {
      res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"invalid_grant"}');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(tokens));
  }

  const server: Server = createServer((req, res) => {
    const tokenPath = /^\/auth\/realms\/([^/]+)\/protocol\/openid-connect\/token$/.exec(req.url ?? '');
    if (tokenPath && req.method === 'POST') {
      void handleToken(decodeURIComponent(tokenPath[1]), req, res);
      return;
    }
    if (/^\/auth\/realms\/[^/]+\/protocol\/openid-connect\/revoke$/.test(req.url ?? '') && req.method === 'POST') {
      void readForm(req).then((form) => {
        revokeBodies.push(form);
        refreshTokens.delete(form.get('token') ?? '');
        res.writeHead(200).end();
      });
      return;
    }
    const match = /^\/auth\/realms\/([^/]+)\/protocol\/openid-connect\/certs$/.exec(req.url ?? '');
    if (!match) {
      res.writeHead(404).end();
      return;
    }
    const realm = decodeURIComponent(match[1]);
    fetches.set(realm, (fetches.get(realm) ?? 0) + 1);
    const mode = modes.get(realm) ?? 'ok';
    if (mode === 'hang') {
      return;
    }
    if (mode === 'missing') {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"Realm does not exist"}');
      return;
    }
    if (mode === 'down') {
      res.writeHead(500).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolveListening) => server.listen(0, '127.0.0.1', resolveListening));
  accessServiceUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    accessServiceUrl,
    publicKeyPem,
    issuer,
    sign(realm, claims = {}, options = {}) {
      return signToken(
        realm,
        { azp: TEST_MCP_CLIENT_ID, sub: 'user-1', scope: 'openid profile', ...claims },
        { audience: TEST_RESOURCE, expiresIn: 300, ...options },
      );
    },
    forge(realm, alg) {
      const payload = base64url(
        JSON.stringify({
          iss: issuer(realm),
          aud: TEST_RESOURCE,
          azp: TEST_MCP_CLIENT_ID,
          sub: 'user-1',
          exp: Math.floor(Date.now() / 1000) + 300,
        }),
      );
      if (alg === 'none') {
        return `${base64url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${payload}.`;
      }
      const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: TEST_KID }));
      const signature = createHmac('sha256', publicKeyPem).update(`${header}.${payload}`).digest('base64url');
      return `${header}.${payload}.${signature}`;
    },
    setMode: (realm, mode) => modes.set(realm, mode),
    fetchCount: (realm) =>
      realm === undefined ? [...fetches.values()].reduce((sum, count) => sum + count, 0) : (fetches.get(realm) ?? 0),
    issueCode(realm, codeChallenge, options = {}) {
      const code = randomBytes(16).toString('hex');
      codes.set(code, { realm, codeChallenge, ...options });
      return code;
    },
    tokenRequests: () => [...tokenBodies],
    revokeRequests: () => [...revokeBodies],
    setTokenMode: (mode) => {
      tokenMode = mode;
    },
    hostedAuth: (publicUrl = TEST_PUBLIC_URL, directoryServiceUrl = 'http://127.0.0.1:9') => ({
      publicUrl,
      accessServiceUrl,
      directoryServiceUrl,
      coreRealm: TEST_CORE_REALM,
      mcpClientId: TEST_MCP_CLIENT_ID,
      serverClientId: TEST_SERVER_CLIENT_ID,
      tenantClientId: TEST_TENANT_CLIENT_ID,
      environmentName: 'Dev',
    }),
    async close() {
      sockets.forEach((socket) => socket.destroy());
      await new Promise((resolveClosed) => server.close(() => resolveClosed(undefined)));
    },
  };
}
