import { execFile, execFileSync } from 'child_process';
import { createServer, IncomingMessage, Server } from 'http';
import { AddressInfo } from 'net';
import * as path from 'path';
import { pathToFileURL } from 'url';
import {
  createPlatformServiceConfig,
  TENANT_METRICS_GATEWAY_CLIENT_ID,
  TENANT_METRICS_GATEWAY_SERVICE_CLIENT,
  TENANT_METRICS_VIEWER_ROLE,
} from './configuration';

const scriptPath = path.resolve(__dirname, '../../../../tools/keycloak/backfill-tenant-admin-role.mjs');
const scriptUrl = pathToFileURL(scriptPath).href;

// The script is plain ESM run by node, so it's evaluated in a child process instead of through Jest's transform.
const evaluate = <T>(expression: string, context: Record<string, unknown> = {}): T =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import * as script from '${scriptUrl}';
         const context = JSON.parse(process.env.CONTEXT);
         const run = () => ${expression};
         try { console.log(JSON.stringify({ value: run() })); }
         catch (err) { console.log(JSON.stringify({ error: err.message })); }`,
      ],
      { encoding: 'utf8', env: { ...process.env, CONTEXT: JSON.stringify(context) } },
    ),
  );

interface FakeRole {
  id: string;
  name: string;
  description?: string;
}
interface FakeClient {
  id: string;
  clientId: string;
  roles: FakeRole[];
  [setting: string]: unknown;
}
interface FakeRealm {
  clients: FakeClient[];
  // Role IDs in the tenant-admin composite.
  tenantAdmin: string[];
  failWrites?: boolean;
}

type Handler = (realm: FakeRealm, params: string[], body: unknown, query: URLSearchParams) => [number, unknown?];

const findClient = (realm: FakeRealm, id: string) => realm.clients.find((client) => client.id === id);

// Only the admin API calls the script makes. Paths are relative to /auth/admin/realms/<realm>/.
const routes: [string, RegExp, Handler][] = [
  ['GET', /^clients$/, (r, _, __, q) => [200, r.clients.filter(({ clientId }) => clientId === q.get('clientId'))]],
  [
    'POST',
    /^clients$/,
    (r, _, body: FakeClient) => {
      r.clients.push({ ...body, id: `${body.clientId}-uuid`, roles: [] });
      return [201];
    },
  ],
  [
    'GET',
    /^clients\/([^/]+)\/roles\/([^/]+)$/,
    (r, [id, name]) => {
      const role = findClient(r, id)?.roles.find((candidate) => candidate.name === name);
      return role ? [200, role] : [404];
    },
  ],
  [
    'POST',
    /^clients\/([^/]+)\/roles$/,
    (r, [id], body: FakeRole) => {
      findClient(r, id).roles.push({ ...body, id: `${body.name}-uuid` });
      return [201];
    },
  ],
  [
    'GET',
    /^clients\/tenant-service-uuid\/roles\/tenant-admin\/composites\/clients\/([^/]+)$/,
    (r, [id]) => [200, findClient(r, id).roles.filter((role) => r.tenantAdmin.includes(role.id))],
  ],
  [
    'POST',
    /^clients\/tenant-service-uuid\/roles\/tenant-admin\/composites$/,
    (r, _, body: FakeRole[]) => {
      r.tenantAdmin.push(...body.map(({ id }) => id));
      return [204];
    },
  ],
];

const readBody = async (req: IncomingMessage) => {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
  }
  // The token request is form encoded; admin API bodies are JSON.
  return text && req.headers['content-type'] === 'application/json' ? JSON.parse(text) : undefined;
};

describe('backfill-tenant-admin-role', () => {
  const tenantServiceClient = (): FakeClient => ({
    id: 'tenant-service-uuid',
    clientId: 'urn:ads:platform:tenant-service',
    roles: [{ id: 'tenant-admin-uuid', name: 'tenant-admin' }],
  });
  const tenantRealm = (...clients: FakeClient[]): FakeRealm => ({
    clients: [tenantServiceClient(), ...clients],
    tenantAdmin: [],
  });
  const target = [
    '--service',
    TENANT_METRICS_GATEWAY_CLIENT_ID,
    '--role',
    TENANT_METRICS_VIEWER_ROLE,
    '--description',
    'Viewer role.',
  ];

  let realms: Record<string, FakeRealm>;
  let writes: string[];
  let tokenRequests: number;
  let server: Server;
  let url: string;

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const send = (status: number, json?: unknown) => {
        res.writeHead(status, json ? { 'Content-Type': 'application/json' } : {});
        res.end(json ? JSON.stringify(json) : undefined);
      };
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');
      const body = await readBody(req);
      if (pathname === '/auth/realms/master/protocol/openid-connect/token') {
        tokenRequests++;
        return send(200, { access_token: 'admin-token' });
      }
      if (req.headers.authorization !== 'Bearer admin-token') {
        return send(401);
      }
      if (pathname === '/auth/admin/realms') {
        return send(
          200,
          Object.keys(realms).map((realm) => ({ realm })),
        );
      }

      const [, realmName, resource] = /^\/auth\/admin\/realms\/([^/]+)\/(.+)$/.exec(pathname) ?? [];
      const realm = realms[decodeURIComponent(realmName)];
      const route = routes.find(([method, pattern]) => method === req.method && pattern.test(resource));
      if (!realm || !route) {
        return send(404);
      }
      if (req.method !== 'GET') {
        writes.push(`${req.method} ${realmName}/${resource}`);
        if (realm.failWrites) {
          return send(500, { error: 'unknown_error' });
        }
      }
      const [status, json] = route[2](realm, route[1].exec(resource).slice(1), body, searchParams);
      send(status, json);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    writes = [];
    tokenRequests = 0;
  });

  // Asynchronous, so the fake Keycloak in this process can answer while the script runs.
  const runWith = (env: Record<string, string>, args: string[]) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((resolve) =>
      execFile(
        process.execPath,
        [scriptPath, '--url', url, ...target, ...args],
        { env: { ...process.env, ...env } },
        (err, stdout, stderr) => resolve({ code: err ? (err.code as number) : 0, stdout, stderr }),
      ),
    );
  const run = (...args: string[]) =>
    runWith({ KEYCLOAK_ADMIN_CLIENT_SECRET: 'secret' }, ['--client-id', 'admin', ...args]);

  it('defines the same client as a newly created realm', () => {
    const { id: _id, ...newRealmClient } = createPlatformServiceConfig(
      TENANT_METRICS_GATEWAY_SERVICE_CLIENT.serviceId,
    ).client;

    const { value } = evaluate<{ value: unknown }>('script.createServiceClient(context.service)', {
      service: TENANT_METRICS_GATEWAY_CLIENT_ID,
    });

    expect(value).toEqual(newRealmClient);
  });

  it('changes nothing without --apply', async () => {
    realms = { acme: tenantRealm() };

    const { code, stdout } = await run();

    expect(code).toBe(0);
    expect(stdout).toContain('[dry run] acme: would be added [client, role, tenant-admin]');
    expect(stdout).toContain('Re-run with --apply');
    expect(writes).toEqual([]);
    expect(realms.acme).toEqual(tenantRealm());
  });

  it('adds the client, role and tenant-admin entry with --apply, and a re-run changes nothing', async () => {
    realms = { acme: tenantRealm() };

    const first = await run('--apply');

    expect(first.code).toBe(0);
    expect(first.stdout).toContain('acme: added [client, role, tenant-admin]');
    const gateway = realms.acme.clients.find(({ clientId }) => clientId === TENANT_METRICS_GATEWAY_CLIENT_ID);
    expect(gateway).toEqual(expect.objectContaining({ bearerOnly: true, standardFlowEnabled: false }));
    expect(gateway.roles).toEqual([
      { id: 'tenant-metrics-viewer-uuid', name: 'tenant-metrics-viewer', description: 'Viewer role.' },
    ]);
    expect(realms.acme.tenantAdmin).toEqual(['tenant-metrics-viewer-uuid']);

    writes = [];
    const second = await run('--apply');

    expect(second.stdout).toContain('acme: already matching');
    expect(writes).toEqual([]);

    const dryRun = await run();

    expect(dryRun.stdout).toContain('[dry run] acme: already matching');
  });

  it('only adds what is missing', async () => {
    realms = {
      acme: tenantRealm({
        id: 'gateway-uuid',
        clientId: TENANT_METRICS_GATEWAY_CLIENT_ID,
        roles: [{ id: 'viewer-uuid', name: TENANT_METRICS_VIEWER_ROLE }],
      }),
    };

    const { stdout } = await run('--apply');

    expect(stdout).toContain('acme: updated [tenant-admin]');
    expect(writes).toEqual(['POST acme/clients/tenant-service-uuid/roles/tenant-admin/composites']);
    expect(realms.acme.tenantAdmin).toEqual(['viewer-uuid']);
  });

  it('skips master, core and realms that are not tenant realms', async () => {
    realms = {
      master: tenantRealm(),
      core: tenantRealm(),
      other: { clients: [], tenantAdmin: [] },
      acme: tenantRealm(),
    };

    const { code, stdout } = await run('--apply');

    expect(code).toBe(0);
    expect(stdout).toContain('other: skipped, not a tenant realm');
    expect(stdout).toMatch(/2 realms, 1 added, 0 updated, 0 already matching, 1 not tenant realms, 0 failed/);
    expect(writes.every((write) => write.startsWith('POST acme/'))).toBe(true);
  });

  it('only processes the realms passed with --realms', async () => {
    realms = { acme: tenantRealm(), autotest: tenantRealm() };

    await run('--realms', 'autotest', '--apply');

    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every((write) => write.startsWith('POST autotest/'))).toBe(true);
    expect(realms.acme).toEqual(tenantRealm());
  });

  it('uses KEYCLOAK_ADMIN_TOKEN instead of signing in with a client', async () => {
    realms = { acme: tenantRealm() };

    const { code, stdout } = await runWith({ KEYCLOAK_ADMIN_TOKEN: 'admin-token' }, ['--realms', 'acme']);

    expect(code).toBe(0);
    expect(stdout).toContain('[dry run] acme: would be added [client, role, tenant-admin]');
    expect(tokenRequests).toBe(0);
  });

  it('reports a failing realm, still processes the others and exits with 1', async () => {
    realms = { acme: { ...tenantRealm(), failWrites: true }, beta: tenantRealm() };

    const { code, stdout, stderr } = await run('--apply');

    expect(code).toBe(1);
    expect(stderr).toContain('! acme: failed: POST /realms/acme/clients failed: 500');
    expect(stderr).toContain('1 realm(s) failed: acme.');
    expect(stdout).toContain('beta: added [client, role, tenant-admin]');
  });

  describe('parseArgs', () => {
    const parse = (argv: string[]) =>
      evaluate<{ value?: { apply: boolean; clientSecret: string; realms: string[] }; error?: string }>(
        'script.parseArgs(context.argv, { KEYCLOAK_ADMIN_CLIENT_SECRET: "secret" })',
        { argv: ['--url', 'https://access.example', '--client-id', 'admin', ...argv] },
      );

    it('reads the realm list and defaults to a dry run', () => {
      const { value } = parse([...target, '--realms', 'autotest, acme']);

      expect(value).toEqual(
        expect.objectContaining({ apply: false, clientSecret: 'secret', realms: ['autotest', 'acme'] }),
      );
    });

    it.each(['--service', '--role', '--description'])('requires %s', (flag) => {
      const argv = [...target];
      argv.splice(argv.indexOf(flag), 2);

      expect(parse(argv).error).toBe(`Argument ${flag} is required.`);
    });

    it('rejects a service that is not an ADSP service URN', () => {
      const argv = [...target];
      argv[1] = 'tgp-grafana-gateway';

      expect(parse(argv).error).toMatch(/must be a service URN/);
    });
  });
});
