import axios from 'axios';
import { RegistrationConflictError, RegistrationNotFoundError, RegistrationValidationError } from './registrationApi';
import { createRegistrationApi } from './registrationHttpApi';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

describe('createRegistrationApi', () => {
  const base = 'https://tenant.example.com/api/application-registration/v1';
  const api = createRegistrationApi(
    () => 'https://tenant.example.com',
    async () => 'tenant-token',
  );
  const httpError = (status: number, data: unknown) => ({ response: { status, data } });
  const view = {
    clientId: 'form-admin-app',
    enabled: false,
    roles: {},
    clientRoles: ['form-reviewer'],
    issues: { clientMissing: false, unknownRoles: [], unknownPermissions: [] },
  };

  beforeEach(() => {
    axiosMock.request.mockReset();
    axiosMock.isAxiosError.mockImplementation((err) => !!(err as { response?: unknown })?.response);
  });

  it('gets the catalogue with the tenant token', async () => {
    axiosMock.request.mockResolvedValueOnce({ data: { groups: [], permissions: [] } });

    expect(await api.getCatalogue()).toEqual({ groups: [], permissions: [] });
    expect(axiosMock.request).toHaveBeenCalledWith({
      method: 'get',
      url: `${base}/catalogue`,
      data: undefined,
      headers: { Authorization: 'Bearer tenant-token' },
    });
  });

  it('gets the registrable clients', async () => {
    axiosMock.request.mockResolvedValueOnce({ data: { clients: [{ clientId: 'intake-portal', roles: [] }] } });

    expect(await api.getClients()).toEqual([{ clientId: 'intake-portal', roles: [] }]);
    expect(axiosMock.request).toHaveBeenCalledWith(expect.objectContaining({ method: 'get', url: `${base}/clients` }));
  });

  it('lists the registrations', async () => {
    axiosMock.request.mockResolvedValueOnce({ data: { registrations: [view] } });

    expect(await api.list()).toEqual([view]);
    expect(axiosMock.request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'get', url: `${base}/registrations` }),
    );
  });

  it('creates a registration with POST', async () => {
    const request = { clientId: 'form-admin-app', roles: { 'form-reviewer': ['form.read'] } };
    axiosMock.request.mockResolvedValueOnce({ data: view });

    expect(await api.create(request)).toEqual(view);
    expect(axiosMock.request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'post', url: `${base}/registrations`, data: request }),
    );
  });

  it('updates a registration with PUT at its encoded client ID', async () => {
    const request = { enabled: true, roles: { user: ['form.read'] }, expectedLastChangeAt: null };
    axiosMock.request.mockResolvedValueOnce({ data: view });

    await api.update('urn:ads:acme:a/b', request);
    expect(axiosMock.request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'put', url: `${base}/registrations/urn%3Aads%3Aacme%3Aa%2Fb`, data: request }),
    );
  });

  it('deletes a registration with DELETE at its encoded client ID', async () => {
    axiosMock.request.mockResolvedValueOnce({ data: '' });

    await api.delete('team/app');
    expect(axiosMock.request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'delete', url: `${base}/registrations/team%2Fapp` }),
    );
  });

  it('throws RegistrationConflictError for 409', async () => {
    axiosMock.request.mockRejectedValueOnce(httpError(409, { errorMessage: 'Changed after it was read.' }));

    await expect(api.update('a', { enabled: false, roles: {}, expectedLastChangeAt: null })).rejects.toBeInstanceOf(
      RegistrationConflictError,
    );
  });

  it('throws RegistrationNotFoundError for 404', async () => {
    axiosMock.request.mockRejectedValueOnce(httpError(404, { errorMessage: 'Not found.' }));

    await expect(api.delete('a')).rejects.toBeInstanceOf(RegistrationNotFoundError);
  });

  it('throws RegistrationValidationError with the errors for a 400 that has errors', async () => {
    const errors = [{ path: 'roles.ghost', message: "Role 'ghost' is not a role of the client." }];
    axiosMock.request.mockRejectedValueOnce(httpError(400, { errorMessage: 'Not valid.', errors }));

    const error = await api.create({ clientId: 'a', roles: {} }).catch((err) => err);
    expect(error).toBeInstanceOf(RegistrationValidationError);
    expect(error.errors).toEqual(errors);
  });

  it('throws a plain error with the server message for other failures', async () => {
    axiosMock.request.mockRejectedValueOnce(httpError(403, { errorMessage: 'Not permitted.' }));

    await expect(api.list()).rejects.toThrow('Not permitted.');
  });

  it('refuses to call when the service URL is not known', async () => {
    const unconfigured = createRegistrationApi(
      () => undefined,
      async () => 't',
    );
    await expect(unconfigured.list()).rejects.toThrow('Application registration service is not available.');
    expect(axiosMock.request).not.toHaveBeenCalled();
  });
});
