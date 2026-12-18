import { KeycloakAccessError, KeycloakConflictError, toRegistrationKeycloak } from './keycloak';

const keycloakError = (status: number) => Object.assign(new Error('Request failed'), { response: { status } });

describe('toRegistrationKeycloak', () => {
  const clients = { find: jest.fn(), listRoles: jest.fn(), create: jest.fn(), createRole: jest.fn() };
  const keycloak = toRegistrationKeycloak({ clients } as never);

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('lists the clients of the realm', async () => {
    clients.find.mockResolvedValue([
      {
        id: 'k1',
        clientId: 'form-admin-app',
        name: 'Form Admin App',
        bearerOnly: false,
        protocol: 'openid-connect',
        standardFlowEnabled: false,
        implicitFlowEnabled: true,
        serviceAccountsEnabled: true,
      },
    ]);

    await expect(keycloak.listClients()).resolves.toEqual([
      {
        id: 'k1',
        clientId: 'form-admin-app',
        name: 'Form Admin App',
        bearerOnly: false,
        protocol: 'openid-connect',
        standardFlowEnabled: false,
        implicitFlowEnabled: true,
        serviceAccountsEnabled: true,
      },
    ]);
  });

  it('uses the Keycloak defaults for client settings that Keycloak leaves out', async () => {
    clients.find.mockResolvedValue([{ id: 'k2', clientId: 'intake-api', bearerOnly: true }]);

    await expect(keycloak.listClients()).resolves.toEqual([
      {
        id: 'k2',
        clientId: 'intake-api',
        name: undefined,
        bearerOnly: true,
        protocol: 'openid-connect',
        standardFlowEnabled: true,
        implicitFlowEnabled: false,
        serviceAccountsEnabled: false,
      },
    ]);
  });

  it('lists the role names of a client by its internal id', async () => {
    clients.listRoles.mockResolvedValue([{ name: 'form-reviewer' }, { name: 'form-supervisor' }]);

    await expect(keycloak.listClientRoles('k1')).resolves.toEqual(['form-reviewer', 'form-supervisor']);
    expect(clients.listRoles).toHaveBeenCalledWith({ id: 'k1' });
  });

  it.each([401, 403])('throws KeycloakAccessError when Keycloak answers %s', async (status) => {
    clients.find.mockRejectedValue(keycloakError(status));

    await expect(keycloak.listClients()).rejects.toBeInstanceOf(KeycloakAccessError);
  });

  it('passes other Keycloak errors through', async () => {
    const error = keycloakError(500);
    clients.listRoles.mockRejectedValue(error);

    await expect(keycloak.listClientRoles('k1')).rejects.toBe(error);
  });

  it('creates a client and returns it with the internal id that Keycloak gives it', async () => {
    clients.create.mockResolvedValue({ id: 'k9' });

    await expect(
      keycloak.createClient({ clientId: 'intake-portal', name: 'Intake Portal', publicClient: true }),
    ).resolves.toEqual({
      id: 'k9',
      clientId: 'intake-portal',
      name: 'Intake Portal',
      bearerOnly: false,
      protocol: 'openid-connect',
      standardFlowEnabled: true,
      implicitFlowEnabled: false,
      serviceAccountsEnabled: false,
    });
    expect(clients.create).toHaveBeenCalledWith({
      clientId: 'intake-portal',
      name: 'Intake Portal',
      publicClient: true,
    });
  });

  it('creates a client role on the client with the internal id', async () => {
    clients.createRole.mockResolvedValue({ roleName: 'clerk' });

    await keycloak.createClientRole('k1', 'clerk');
    expect(clients.createRole).toHaveBeenCalledWith({ id: 'k1', name: 'clerk' });
  });

  it.each([401, 403])('throws KeycloakAccessError for a create when Keycloak answers %s', async (status) => {
    clients.createRole.mockRejectedValue(keycloakError(status));

    const error = await keycloak.createClientRole('k1', 'clerk').catch((err) => err);
    expect(error).toBeInstanceOf(KeycloakAccessError);
    expect(error.operation).toBe('create');
  });

  it('throws KeycloakConflictError when Keycloak answers 409', async () => {
    clients.create.mockRejectedValue(keycloakError(409));

    await expect(keycloak.createClient({ clientId: 'intake-portal' })).rejects.toBeInstanceOf(KeycloakConflictError);
  });
});
