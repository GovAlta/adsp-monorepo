import { getServicesInUse, SERVICE_PROBES } from './servicesInUse';
import * as tokenHandler from './tokenHandler';

const respond = (status: number, body: unknown = {}) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;

describe('getServicesInUse', () => {
  afterEach(() => jest.restoreAllMocks());

  it('checks every service through the tenant, with its own token', async () => {
    const tenantFetch = jest.spyOn(tokenHandler, 'tenantFetch').mockResolvedValue(respond(200, { results: [] }));

    await getServicesInUse('t1');

    expect(tenantFetch.mock.calls.map(([tenantId, target, path]) => [tenantId, target, path])).toEqual(
      SERVICE_PROBES.map(({ target, path }) => ['t1', target, path]),
    );
  });

  it("lists only the services with results, leaving out the ones the user can't read", async () => {
    jest
      .spyOn(tokenHandler, 'tenantFetch')
      .mockImplementation(async (_t, target) =>
        target === 'form-service'
          ? respond(200, { results: [{ id: 'f1' }] })
          : target === 'file-service'
            ? respond(403)
            : respond(200, { results: [] }),
      );

    expect(await getServicesInUse('t1')).toEqual(['Form']);
  });

  it("lists none when the user's roles can't read any of them", async () => {
    jest.spyOn(tokenHandler, 'tenantFetch').mockResolvedValue(respond(401));

    expect(await getServicesInUse('t1')).toEqual([]);
  });
});
