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

  it('tells the user to sign in again for 401', async () => {
    axiosMock.request.mockRejectedValueOnce(httpError(401, 'Unauthorized'));

    await expect(api.list()).rejects.toThrow(
      'The registration service did not accept your sign-in. Sign out, sign in again, and reload this page. If the problem continues, contact the ADSP team.',
    );
  });

  it('tells the user which role to ask for when the API refuses them', async () => {
    axiosMock.request.mockRejectedValueOnce(
      httpError(403, { errorMessage: 'User (ID: u) not permitted to manage application registrations.' }),
    );

    await expect(api.list()).rejects.toThrow(
      'You need the tenant-admin role of the urn:ads:platform:tenant-service client. Ask an admin of your tenant to give you this role in Keycloak. Then sign out and sign in again.',
    );
  });

  it('tells the user which Keycloak role to ask for when Keycloak refuses them', async () => {
    axiosMock.request.mockRejectedValueOnce(
      httpError(403, { errorMessage: 'User (ID: u) not permitted to read the clients of the realm.' }),
    );

    await expect(api.getClients()).rejects.toThrow(
      'Keycloak does not let your account read the clients of this realm. Ask an admin of your tenant to give you the view-clients role of the realm-management client in Keycloak. Then sign out and sign in again.',
    );
  });

  it('tells the user to ask for manage-clients when Keycloak refuses a create', async () => {
    axiosMock.request.mockRejectedValueOnce(
      httpError(403, { errorMessage: 'User (ID: u) not permitted to create clients and client roles in the realm.' }),
    );

    await expect(api.createClientRole('intake-portal', 'clerk')).rejects.toThrow(
      'Keycloak does not let your account create clients or client roles in this realm. Ask an admin of your tenant to give you the manage-clients role of the realm-management client in Keycloak. Then sign out and sign in again.',
    );
  });

  it('creates a client with POST', async () => {
    const request = { clientId: 'case-portal', name: 'Case Portal', redirectUris: ['https://case.alberta.ca/*'] };
    axiosMock.request.mockResolvedValueOnce({ data: { clientId: 'case-portal', name: 'Case Portal', roles: [] } });

    expect(await api.createClient(request)).toEqual({ clientId: 'case-portal', name: 'Case Portal', roles: [] });
    expect(axiosMock.request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'post', url: `${base}/clients`, data: request }),
    );
  });

  it('creates a client role with POST at the encoded client ID, and returns its name', async () => {
    axiosMock.request.mockResolvedValueOnce({ data: { name: 'clerk' } });

    expect(await api.createClientRole('team/app', 'clerk')).toBe('clerk');
    expect(axiosMock.request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'post', url: `${base}/clients/team%2Fapp/roles`, data: { name: 'clerk' } }),
    );
  });

  it.each([
    ['list', () => api.list()],
    ['getCatalogue', () => api.getCatalogue()],
    ['getClients', () => api.getClients()],
  ])('says the service is not available when %s gets 404', async (_name, call) => {
    axiosMock.request.mockRejectedValueOnce(httpError(404, '<pre>Cannot GET</pre>'));

    await expect(call()).rejects.toThrow(
      'The application registration service is not available in this environment. Contact the ADSP team.',
    );
  });

  it.each([
    ['a server error', httpError(500, { errorMessage: 'Internal error.' })],
    ['no response', { request: {}, message: 'Network Error' }],
  ])('tells the user to try again for %s', async (_name, err) => {
    axiosMock.request.mockRejectedValueOnce(err);
    axiosMock.isAxiosError.mockReturnValueOnce(true);

    await expect(api.list()).rejects.toThrow(
      'The application registration service did not respond. Try again in a few minutes. If the problem continues, contact the ADSP team.',
    );
  });

  it('refuses to call when the service URL is not known', async () => {
    const unconfigured = createRegistrationApi(
      () => undefined,
      async () => 't',
    );
    await expect(unconfigured.list()).rejects.toThrow('Application registration service is not available.');
    expect(axiosMock.request).not.toHaveBeenCalled();
  });

  it('lists the tenants by ID and name', async () => {
    axiosMock.request.mockResolvedValueOnce({
      data: {
        results: [
          { id: 'urn:ads:platform:tenant-service:v2:/tenants/a1', name: 'Acme', realm: 'acme', status: 'active' },
        ],
        page: { size: 1 },
      },
    });

    await expect(api.listTenants()).resolves.toEqual([
      { id: 'urn:ads:platform:tenant-service:v2:/tenants/a1', name: 'Acme' },
    ]);
    expect(axiosMock.request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'get', url: 'https://tenant.example.com/api/tenant/v2/tenants' }),
    );
  });

  it('keeps the API message in a conflict error', async () => {
    const message = "Client 'x' has another registration that applies in all tenants.";
    axiosMock.request.mockRejectedValueOnce(httpError(409, { errorMessage: message }));

    await expect(api.create({ clientId: 'x', roles: {} })).rejects.toThrow(message);
  });

  describe('in core mode', () => {
    const coreApi = createRegistrationApi(
      () => 'https://tenant.example.com',
      async () => 'core-token',
      { mode: 'core' },
    );

    it('names the adsp-admin role when the API refuses the user', async () => {
      axiosMock.request.mockRejectedValueOnce(
        httpError(403, { errorMessage: 'User (ID: u) not permitted to manage application registrations.' }),
      );
      await expect(coreApi.list()).rejects.toThrow(
        'You need the adsp-admin role in the core realm to manage core registrations.',
      );
    });

    it('names the core realm when Keycloak refuses to show its clients', async () => {
      axiosMock.request.mockRejectedValueOnce(
        httpError(403, { errorMessage: 'User (ID: u) not permitted to read the clients of the realm.' }),
      );
      await expect(coreApi.getClients()).rejects.toThrow(/core realm/);
    });
  });
});
