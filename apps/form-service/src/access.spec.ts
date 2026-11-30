import { adspId, User } from '@abgov/adsp-service-sdk';
import axios from 'axios';
import { Logger } from 'winston';
import { createAccessGroupService } from './access';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('AccessGroupService', () => {
  const tenantId = adspId`urn:ads:platform:tenant-service:v2:/tenants/test`;
  const loggerMock = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as Logger;
  const tenantServiceMock = {
    getTenants: jest.fn(),
    getTenant: jest.fn(),
    getTenantByName: jest.fn(),
    getTenantByRealm: jest.fn(),
  };
  const user = { id: 'reviewer-1', name: 'Reviewer', token: { bearer: 'reviewer-token' } } as unknown as User;
  const adminUrl = 'https://access.test/auth/admin/realms/test-realm';
  const service = createAccessGroupService(new URL('https://access.test'), tenantServiceMock, loggerMock);

  const httpError = (status?: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });

  beforeEach(() => {
    jest.clearAllMocks();
    axiosMock.get.mockReset();
    axiosMock.put.mockReset();
    axiosMock.isAxiosError.mockReturnValue(true);
    tenantServiceMock.getTenant.mockResolvedValue({ id: tenantId, name: 'test', realm: 'test-realm' });
  });

  describe('isMember', () => {
    it.each([
      ['/medical-intake/reviewers', true],
      ['/medical-intake/reviewers/nurses', true],
      ['/medical-intake/reviewers-old', false],
      ['/medical-intake', false],
    ])('reads the groups of the user with their own token (member of %s: %s)', async (path, expected) => {
      axiosMock.get.mockResolvedValueOnce({ data: [{ id: 'g', path }] });

      await expect(service.isMember(tenantId, user, '/medical-intake/reviewers')).resolves.toBe(expected);
      expect(axiosMock.get).toHaveBeenCalledWith(
        `${adminUrl}/users/reviewer-1/groups`,
        expect.objectContaining({
          headers: { Authorization: 'Bearer reviewer-token' },
          params: expect.objectContaining({ briefRepresentation: true }),
        }),
      );
    });

    it.each(['medical-intake/reviewers', '/medical-intake/reviewers/'])(
      'matches the group whatever the slashes of the configured path (%s)',
      async (configured) => {
        axiosMock.get.mockResolvedValueOnce({ data: [{ id: 'g', path: '/medical-intake/reviewers' }] });

        await expect(service.isMember(tenantId, user, configured)).resolves.toBe(true);
      },
    );

    it('responds forbidden, naming the Keycloak role, when Keycloak refuses', async () => {
      axiosMock.get.mockRejectedValueOnce(httpError(403));

      await expect(service.isMember(tenantId, user, '/reviewers')).rejects.toMatchObject({
        message: expect.stringContaining('view-users'),
        extra: { statusCode: 403 },
      });
    });

    it('responds bad gateway when Keycloak cannot be reached', async () => {
      axiosMock.get.mockRejectedValueOnce(httpError(undefined));

      await expect(service.isMember(tenantId, user, '/reviewers')).rejects.toMatchObject({
        extra: { statusCode: 502 },
      });
    });
  });

  describe('addMember', () => {
    it('finds the group by path and adds the user to it with the reviewer token', async () => {
      axiosMock.get.mockResolvedValueOnce({ data: { id: 'group-1', path: '/Medical intake/applicants' } });
      axiosMock.put.mockResolvedValueOnce({ status: 204 });

      await service.addMember(tenantId, user, 'applicant-1', '/Medical intake/applicants');

      expect(axiosMock.get).toHaveBeenCalledWith(
        `${adminUrl}/group-by-path/Medical%20intake/applicants`,
        expect.objectContaining({ headers: { Authorization: 'Bearer reviewer-token' } }),
      );
      expect(axiosMock.put).toHaveBeenCalledWith(
        `${adminUrl}/users/applicant-1/groups/group-1`,
        undefined,
        expect.objectContaining({ headers: { Authorization: 'Bearer reviewer-token' } }),
      );
    });

    it('responds bad request when the group does not exist', async () => {
      axiosMock.get.mockRejectedValueOnce(httpError(404));

      await expect(service.addMember(tenantId, user, 'applicant-1', '/missing')).rejects.toMatchObject({
        extra: { statusCode: 400 },
      });
      expect(axiosMock.put).not.toHaveBeenCalled();
    });

    it('responds bad request when the applicant account no longer exists', async () => {
      axiosMock.get.mockResolvedValueOnce({ data: { id: 'group-1', path: '/applicants' } });
      axiosMock.put.mockRejectedValueOnce(httpError(404));

      await expect(service.addMember(tenantId, user, 'applicant-1', '/applicants')).rejects.toMatchObject({
        message: expect.stringContaining('no longer exists'),
        extra: { statusCode: 400 },
      });
    });

    it.each([401, 403])('responds forbidden, naming the Keycloak role, when Keycloak responds %s', async (status) => {
      axiosMock.get.mockResolvedValueOnce({ data: { id: 'group-1', path: '/applicants' } });
      axiosMock.put.mockRejectedValueOnce(httpError(status));

      await expect(service.addMember(tenantId, user, 'applicant-1', '/applicants')).rejects.toMatchObject({
        message: expect.stringContaining('manage-users'),
        extra: { statusCode: 403 },
      });
    });
  });
});
