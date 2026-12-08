export interface HostTableEntry {
  hosts: string[];
  upstream: string;
  timeoutMs?: number;
}

export interface ProxyTarget {
  upstream: URL;
  timeoutMs: number;
}

export const DEFAULT_TIMEOUT_MS = 960000;

export class InvalidHostTableError extends Error {
  constructor(message: string) {
    super(`Invalid host table: ${message}`);
    this.name = 'InvalidHostTableError';
  }
}

const NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const IPV6 = /^\[[0-9a-f:.]+\]$/;
const PORT = /^[0-9]{1,5}$/;
const DIRECT_SERVICE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?-direct$/;
const PROXY_SERVICE = 'adsp-proxy-direct';

// Returns the host name of a Host value in lower case, without its port and one trailing dot.
// Returns undefined when the value is not a host name or bracketed IPv6 address with an optional numeric port.
function parseHost(value: string): string | undefined {
  const lower = value.trim().toLowerCase();
  const end = lower.startsWith('[') ? lower.indexOf(']') + 1 : 0;
  if (end === 0 && lower.startsWith('[')) {
    return undefined;
  }
  const colon = lower.indexOf(':', end);
  const name = colon === -1 ? lower : lower.substring(0, colon);
  if (colon !== -1 && !PORT.test(lower.substring(colon + 1))) {
    return undefined;
  }
  if (end > 0) {
    return name.length === end && IPV6.test(name) ? name : undefined;
  }
  const withoutDot = name.endsWith('.') ? name.substring(0, name.length - 1) : name;
  return NAME.test(withoutDot) ? withoutDot : undefined;
}

function parseTableHost(value: unknown, index: number): string {
  const host = typeof value === 'string' ? parseHost(value) : undefined;
  if (!host || (value as string).trim().toLowerCase().replace(/\.$/, '') !== host) {
    throw new InvalidHostTableError(`entry ${index} has a host that is not a host name without a port.`);
  }
  return host;
}

function parseUpstream(value: unknown, index: number): URL {
  let upstream: URL;
  try {
    upstream = new URL(String(value));
  } catch {
    throw new InvalidHostTableError(`entry ${index} upstream is not a URL.`);
  }
  if (upstream.protocol !== 'http:') {
    throw new InvalidHostTableError(`entry ${index} upstream must use http.`);
  }
  if (upstream.username || upstream.password || upstream.pathname !== '/' || upstream.search || upstream.hash) {
    throw new InvalidHostTableError(`entry ${index} upstream must have only a scheme, a host and a port.`);
  }
  // This enforces the naming convention only: the upstream is a Service in this namespace named <service>-direct.
  // That the Service selects the service's own pods, and not the proxy, is set by its template and checked by
  // deploymentConfig.spec.ts.
  if (!DIRECT_SERVICE.test(upstream.hostname) || upstream.hostname === PROXY_SERVICE) {
    throw new InvalidHostTableError(`entry ${index} upstream must be a <service>-direct Service in this namespace.`);
  }
  return upstream;
}

function parseTimeout(value: unknown, index: number): number {
  if (value === undefined) {
    return DEFAULT_TIMEOUT_MS;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new InvalidHostTableError(`entry ${index} timeoutMs must be a positive integer.`);
  }
  return value;
}

export class HostTable {
  private constructor(private readonly targets: Map<string, ProxyTarget>) {}

  static parse(json: string): HostTable {
    let entries: unknown;
    try {
      entries = JSON.parse(json);
    } catch {
      throw new InvalidHostTableError('it is not valid JSON.');
    }
    if (!Array.isArray(entries)) {
      throw new InvalidHostTableError('it must be a JSON array.');
    }

    const targets = new Map<string, ProxyTarget>();
    entries.forEach((entry: Partial<HostTableEntry>, index) => {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.hosts) || entry.hosts.length === 0) {
        throw new InvalidHostTableError(`entry ${index} must have a non-empty hosts array.`);
      }
      const target = {
        upstream: parseUpstream(entry.upstream, index),
        timeoutMs: parseTimeout(entry.timeoutMs, index),
      };
      for (const host of entry.hosts) {
        const key = parseTableHost(host, index);
        if (targets.has(key)) {
          throw new InvalidHostTableError(`host ${key} is listed more than once.`);
        }
        targets.set(key, target);
      }
    });
    return new HostTable(targets);
  }

  get size(): number {
    return this.targets.size;
  }

  resolve(hostHeader: string | undefined): ProxyTarget | undefined {
    const host = hostHeader ? parseHost(hostHeader) : undefined;
    return host ? this.targets.get(host) : undefined;
  }
}
