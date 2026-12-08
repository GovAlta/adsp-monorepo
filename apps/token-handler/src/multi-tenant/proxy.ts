import { ServiceDirectory } from '@abgov/adsp-service-sdk';
import { Request } from 'express';
import { Logger } from 'winston';

import { AuthenticationClient, TargetProxy } from '../token/model';
import { Target, UserSessionData } from '../token/types';

const TENANT_TARGET_PREFIX = /^\/token-handler\/v1\/multi-tenant\/tenants\/[^/?]*/i;

type Refresh = (req: Request, tokenSet: UserSessionData) => Promise<string>;

/**
 * Proxies requests to a target with the tenant's token from the multi-tenant session. Path checks, header handling and
 * upstream resolution are those of TargetProxy.
 */
export class MultiTenantTargetProxy extends TargetProxy {
  constructor(
    logger: Logger,
    client: AuthenticationClient,
    directory: ServiceDirectory,
    target: Target,
    private readonly refresh: Refresh,
  ) {
    super(logger, client, directory, target);
  }

  // The token set of the tenant in the path is the user of the request.
  async getUserToken(req: Request) {
    const tokenSet = req.user as UserSessionData;
    return tokenSet.exp * 1000 - Date.now() < 60000 ? await this.refresh(req, tokenSet) : tokenSet.accessToken;
  }

  // Without the tenant, the path has the form TargetProxy resolves: /token-handler/v1/targets/{targetId}/...
  resolveRequestPath(upstreamUrl: URL, req: Request): string {
    const originalUrl = req.originalUrl.replace(TENANT_TARGET_PREFIX, '/token-handler/v1');
    return super.resolveRequestPath(upstreamUrl, { originalUrl } as Request);
  }
}

const proxies = new WeakMap<AuthenticationClient, Map<string, MultiTenantTargetProxy>>();

export function getTargetProxy(
  logger: Logger,
  client: AuthenticationClient,
  directory: ServiceDirectory,
  target: Target,
  refresh: Refresh,
): MultiTenantTargetProxy {
  let clientProxies = proxies.get(client);
  if (!clientProxies) {
    clientProxies = new Map();
    proxies.set(client, clientProxies);
  }

  let proxy = clientProxies.get(target.id);
  if (!proxy) {
    proxy = new MultiTenantTargetProxy(logger, client, directory, target, refresh);
    clientProxies.set(target.id, proxy);
  }
  return proxy;
}
