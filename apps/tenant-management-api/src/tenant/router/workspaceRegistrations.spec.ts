import { Request, Response } from 'express';
import { Logger } from 'winston';
import { registerWorkspaceClients } from './workspaceRegistrations';

describe('registerWorkspaceClients', () => {
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const tenants = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, name: `Tenant ${i}`, realm: `realm-${i}` }));
  const repositoryMock = { find: jest.fn(async () => tenants) };
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it('keeps 10 tenants in progress, starting the next as soon as one finishes', async () => {
    const finish: Record<string, () => void> = {};
    const registrar = {
      isRegistered: jest.fn(async () => false),
      register: jest.fn(({ realm }) => new Promise<void>((resolve) => (finish[realm] = resolve))),
    };
    const res = { send: jest.fn() };

    const done = registerWorkspaceClients(loggerMock, repositoryMock as never, registrar)(
      {} as Request,
      res as unknown as Response,
      jest.fn(),
    );
    await flush();
    expect(registrar.register).toHaveBeenCalledTimes(10);

    finish['realm-0']();
    await flush();
    expect(registrar.register).toHaveBeenCalledTimes(11);

    Object.keys(finish).forEach((realm) => finish[realm]());
    await flush();
    Object.keys(finish).forEach((realm) => finish[realm]());
    await done;
    expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ alreadyRegistered: 0, failed: [] }));
    expect(res.send.mock.calls[0][0].registered).toHaveLength(12);
  });
});
