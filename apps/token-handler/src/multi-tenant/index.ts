import { EventService, ServiceDirectory, TenantService } from '@abgov/adsp-service-sdk';
import * as createRedisSession from 'connect-redis';
import { Application, RequestHandler } from 'express';
import * as session from 'express-session';
import { PassportStatic, Strategy } from 'passport';
import { RedisClient } from 'redis';
import { Logger } from 'winston';

import { ClientCredentialRepository } from '../token/repository';
import { createKey, decryptAndDeserialize, serializeAndEncrypt } from '../util';
import { createMultiTenantRouter } from './router';

export { CoreRealmConfiguration, createCoreRealmRepository } from './core';

const RedisStore = createRedisSession(session);

export const MULTI_TENANT_PATH = '/token-handler/v1/multi-tenant';

interface MultiTenantOptions {
  accessServiceUrl: URL;
  configurationHandler: RequestHandler;
  coreStrategy: Strategy;
  coreRealmRepository: ClientCredentialRepository;
  directory: ServiceDirectory;
  eventService: EventService;
  logger: Logger;
  metricsHandler: RequestHandler;
  passport: PassportStatic;
  platformDirectory: ServiceDirectory;
  redisClient: RedisClient;
  sessionSecret: string;
  storeSecret: string;
  tenantService: TenantService;
  traceHandler: RequestHandler;
}

/**
 * Adds the multi-tenant endpoints. They have their own session cookie, so they never share session data with the other
 * token handler endpoints, and must be applied before those endpoints' session middleware.
 */
export function applyMultiTenantMiddleware(
  app: Application,
  { metricsHandler, passport, redisClient, sessionSecret, storeSecret, traceHandler, ...options }: MultiTenantOptions,
) {
  const key = createKey(storeSecret);
  const store = new RedisStore({
    client: redisClient,
    prefix: 'mtsess:',
    serializer: {
      stringify: (data: unknown) => serializeAndEncrypt(key, data),
      parse: (text: string) => decryptAndDeserialize(key, text),
    },
  });

  app.use(MULTI_TENANT_PATH, [
    traceHandler,
    metricsHandler,
    session({
      name: 'adsp_tk_mt_session',
      secret: sessionSecret,
      cookie: { secure: 'auto', sameSite: 'lax', httpOnly: true },
      resave: false,
      saveUninitialized: false,
      store,
      unset: 'destroy',
    }),
    passport.initialize(),
    createMultiTenantRouter({ ...options, passport }),
  ]);
}
