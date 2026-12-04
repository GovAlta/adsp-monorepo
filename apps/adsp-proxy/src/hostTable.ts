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

function normalizeHost(host: string): string {
  const lower = host.trim().toLowerCase();
  if (lower.startsWith('[')) {
    const end = lower.indexOf(']');
    return end === -1 ? lower : lower.substring(0, end + 1);
  }
  const colon = lower.indexOf(':');
  const name = colon === -1 ? lower : lower.substring(0, colon);
  return name.endsWith('.') ? name.substring(0, name.length - 1) : name;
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
  // Forwarding to anything but a -direct Service could lead back to the proxy itself.
  if (!upstream.hostname.split('.')[0].endsWith('-direct')) {
    throw new InvalidHostTableError(`entry ${index} upstream must be a -direct Service.`);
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
        const key = typeof host === 'string' ? normalizeHost(host) : '';
        if (!key) {
          throw new InvalidHostTableError(`entry ${index} has a blank host.`);
        }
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
    return hostHeader ? this.targets.get(normalizeHost(hostHeader)) : undefined;
  }
}
