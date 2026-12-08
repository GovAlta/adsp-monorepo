import * as express from 'express';
import { Logger } from 'winston';
import { applyTenantMiddleware } from './index';
import { createTenantRouter, createTenantV2Router } from './router';

jest.mock('./router', () => ({
  createTenantRouter: jest.fn(() => jest.fn((_req, _res, next) => next())),
  createTenantV2Router: jest.fn(() => jest.fn((_req, _res, next) => next())),
}));

describe('applyTenantMiddleware', () => {
  it('gives the configured creation limit to the v1 and v2 routers', () => {
    applyTenantMiddleware(express(), {
      logger: {} as Logger,
      tenantRepository: {} as never,
      eventService: {} as never,
      auditService: {} as never,
      configurationHandler: jest.fn(),
      realmService: {} as never,
      provisioning: {} as never,
      creationLimitPerUser: 3,
    });

    expect(createTenantRouter).toHaveBeenCalledWith(expect.objectContaining({ creationLimitPerUser: 3 }));
    expect(createTenantV2Router).toHaveBeenCalledWith(expect.objectContaining({ creationLimitPerUser: 3 }));
  });
});
