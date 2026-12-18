import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RegistrationView } from '@core-services/permission-catalogue';
import { ApplicationRegistrationsTab } from './ApplicationRegistrationsTab';
import { CoreSessionExpiredError } from '@lib/coreSession';
import { RegistrationApi, RegistrationNotFoundError } from './registrationApi';

// Web component test IDs are rendered as the testid attribute.
const goaElement = (testId: string) =>
  document.querySelector(`[testid="${testId}"], [data-testid="${testId}"]`) as Element;
const click = (testId: string) => {
  const el = goaElement(testId);
  if (el.tagName === 'BUTTON') {
    fireEvent.click(el);
  } else {
    fireEvent(el, new CustomEvent('_click'));
  }
};
const type = (testId: string, value: string) =>
  fireEvent(goaElement(testId), new CustomEvent('_change', { detail: { name: testId, value } }));
const row = (clientId: string) => screen.getByTestId(`registration-row-${clientId}`);
const permissionIds = (el: Element) => Array.from(el.querySelectorAll('li strong')).map((id) => id.textContent);
const codes = (el: Element) => Array.from(el.querySelectorAll('code')).map((code) => code.textContent);

const noIssues = { clientMissing: false, unknownRoles: [], unknownPermissions: [] };
const views = (): RegistrationView[] => [
  {
    registeringTenantId: 'urn:ads:platform:tenant-service:v2:/tenants/acme',
    tenantScope: { type: 'selected', tenantIds: ['urn:ads:platform:tenant-service:v2:/tenants/acme'] },
    clientId: 'form-admin-app',
    clientName: 'Form Admin App',
    enabled: true,
    roles: {
      'form-reviewer': ['formSubmission.read', 'formSubmission.setDisposition', 'x.gone'],
      'form-supervisor': ['formDefinition.read', 'formSubmission.read'],
    },
    clientRoles: ['form-reviewer', 'form-supervisor', 'form-auditor'],
    lastChange: { userId: 'u', userName: 'Jane Admin', at: '2026-12-10T22:00:00.000Z' },
    issues: { ...noIssues, unknownPermissions: ['x.gone'] },
  },
  {
    registeringTenantId: 'urn:ads:platform:tenant-service:v2:/tenants/acme',
    tenantScope: { type: 'selected', tenantIds: ['urn:ads:platform:tenant-service:v2:/tenants/acme'] },
    clientId: 'form-gateway',
    clientName: 'Form Gateway',
    enabled: true,
    roles: { 'form-user': ['form.read'] },
    clientRoles: ['form-user'],
    issues: noIssues,
  },
  {
    registeringTenantId: 'urn:ads:platform:tenant-service:v2:/tenants/acme',
    tenantScope: { type: 'selected', tenantIds: ['urn:ads:platform:tenant-service:v2:/tenants/acme'] },
    clientId: 'grants-portal',
    enabled: false,
    roles: { user: ['form.read'] },
    clientRoles: [],
    issues: { ...noIssues, clientMissing: true },
  },
  {
    registeringTenantId: 'urn:ads:platform:tenant-service:v2:/tenants/acme',
    tenantScope: { type: 'selected', tenantIds: ['urn:ads:platform:tenant-service:v2:/tenants/acme'] },
    clientId: 'intake-portal',
    enabled: false,
    roles: { ghost: ['form.read'] },
    clientRoles: ['applicant', 'clerk'],
    issues: { ...noIssues, unknownRoles: ['ghost'] },
  },
];

const createApi = (): jest.Mocked<RegistrationApi> => ({
  getCatalogue: jest.fn().mockResolvedValue({ groups: [], permissions: [] }),
  getClients: jest.fn().mockResolvedValue([
    { clientId: 'intake-portal-2', name: 'Intake Portal 2', roles: ['applicant'] },
    { clientId: 'case-app', roles: ['worker'] },
  ]),
  list: jest.fn().mockResolvedValue(views()),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn().mockResolvedValue(undefined),
  listTenants: jest.fn().mockResolvedValue([]),
  createClient: jest.fn(),
  createClientRole: jest.fn(),
});

describe('ApplicationRegistrationsTab', () => {
  it('shows each registration with its roles, permissions, proxy state and status', async () => {
    render(<ApplicationRegistrationsTab tenantApi={createApi()} />);
    await waitFor(() => expect(row('form-admin-app')).toBeTruthy());

    expect(row('form-admin-app').textContent).toContain('Form Admin App');
    expect(screen.getByTestId('registration-roles-form-admin-app').textContent).toBe('2 of 3');
    expect(screen.getByTestId('registration-permissions-form-admin-app').textContent).toBe('4');
    expect(screen.getByTestId('registration-proxy-form-admin-app').textContent).toBe('On');
    expect(screen.getByTestId('registration-proxy-grants-portal').textContent).toBe('Off');
    expect(screen.getByTestId('registration-roles-grants-portal').textContent).toBe('1');
    expect(screen.getByTestId('registration-roles-intake-portal').textContent).toBe('0 of 2');
  });

  it.each([
    ['form-admin-app', '1 permission not in catalogue'],
    ['grants-portal', 'Client not found in this realm'],
    ['intake-portal', '1 role not on the client'],
    ['form-gateway', 'No issues'],
  ])('shows the status of %s as "%s"', async (clientId, status) => {
    render(<ApplicationRegistrationsTab tenantApi={createApi()} />);
    await waitFor(() => expect(row(clientId)).toBeTruthy());

    expect(screen.getByTestId(`registration-status-${clientId}`).textContent).toBe(status);
  });

  it('opens a details row that lists each client role with its permissions and their endpoints', async () => {
    const api = createApi();
    api.getCatalogue.mockResolvedValue({
      groups: [],
      permissions: [
        {
          id: 'formSubmission.read',
          name: 'View form submissions',
          description: 'Retrieve existing form submissions.',
          service: 'urn:ads:platform:form-service',
          group: 'submissions',
          endpoints: [{ method: 'GET', path: '/form/v1/submissions' }],
        },
      ],
    });
    render(<ApplicationRegistrationsTab tenantApi={api} />);
    await waitFor(() => expect(api.getCatalogue).toHaveBeenCalled());
    await waitFor(() => expect(row('form-admin-app')).toBeTruthy());
    expect(screen.queryByTestId('registration-details-row-form-admin-app')).toBeNull();

    click('registration-details-form-admin-app');

    const reviewer = screen.getByTestId('registration-details-form-admin-app-form-reviewer');
    expect(permissionIds(reviewer)).toEqual(['formSubmission.read', 'formSubmission.setDisposition', 'x.gone']);
    expect(codes(screen.getByTestId('registration-details-form-admin-app-form-reviewer-formSubmission.read'))).toEqual([
      'GET /form/v1/submissions',
    ]);
    expect(
      screen
        .getByTestId('registration-details-form-admin-app-form-reviewer-x.gone')
        .querySelector('goa-badge')
        .getAttribute('content'),
    ).toBe('Not in catalogue');
    expect(screen.getByTestId('registration-details-form-admin-app-form-auditor').textContent).toContain('Not mapped');
  });

  it('deletes a registration after confirmation', async () => {
    const api = createApi();
    render(<ApplicationRegistrationsTab tenantApi={api} />);
    await waitFor(() => expect(row('form-gateway')).toBeTruthy());

    click('registration-delete-form-gateway');
    expect(api.delete).not.toHaveBeenCalled();
    click('registration-delete-confirm');

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('form-gateway'));
    await waitFor(() => expect(screen.queryByTestId('registration-row-form-gateway')).toBeNull());
  });

  it('reloads the list when the registration to delete no longer exists', async () => {
    const api = createApi();
    api.delete.mockRejectedValueOnce(new RegistrationNotFoundError('Not found.'));
    api.list
      .mockResolvedValueOnce(views())
      .mockResolvedValueOnce(views().filter(({ clientId }) => clientId !== 'form-gateway'));
    render(<ApplicationRegistrationsTab tenantApi={api} />);
    await waitFor(() => expect(row('form-gateway')).toBeTruthy());

    click('registration-delete-form-gateway');
    click('registration-delete-confirm');

    await waitFor(() => expect(screen.getByText('This registration no longer exists.')).toBeTruthy());
    expect(api.list).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByTestId('registration-row-form-gateway')).toBeNull());
  });

  it('returns to the reloaded list when the registration to save no longer exists', async () => {
    const api = createApi();
    api.update.mockRejectedValueOnce(new RegistrationNotFoundError('Not found.'));
    api.list
      .mockResolvedValueOnce(views())
      .mockResolvedValueOnce(views().filter(({ clientId }) => clientId !== 'form-gateway'));
    render(<ApplicationRegistrationsTab tenantApi={api} />);
    await waitFor(() => expect(row('form-gateway')).toBeTruthy());

    click('registration-edit-form-gateway');
    click('registration-save');

    await waitFor(() => expect(screen.getByText('This registration no longer exists.')).toBeTruthy());
    expect(screen.queryByTestId('registration-editor')).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('registration-row-form-gateway')).toBeNull());
  });

  it('adds a registration by selecting a client, then opens the editor', async () => {
    const api = createApi();
    render(<ApplicationRegistrationsTab tenantApi={api} />);
    await waitFor(() => expect(row('form-admin-app')).toBeTruthy());

    click('registration-add');
    await waitFor(() => expect(goaElement('registration-add-client')).toBeTruthy());
    expect(api.getClients).toHaveBeenCalled();
    expect(goaElement('registration-add-continue').getAttribute('disabled')).toBe('true');

    fireEvent(
      goaElement('registration-add-client'),
      new CustomEvent('_change', { detail: { name: 'client', value: 'case-app' } }),
    );
    expect(goaElement('registration-add-continue').hasAttribute('disabled')).toBe(false);
    click('registration-add-continue');

    await waitFor(() => expect(screen.getByTestId('registration-editor')).toBeTruthy());
    expect(screen.getByTestId('registration-editor').textContent).toContain('case-app');
  });

  it('creates a client in the dialog, selects it, and opens the editor where the admin adds its first role', async () => {
    const api = createApi();
    api.createClient.mockResolvedValue({ clientId: 'benefits-portal', name: 'Benefits Portal', roles: [] });
    api.createClientRole.mockResolvedValue('applicant');
    render(<ApplicationRegistrationsTab tenantApi={api} />);
    await waitFor(() => expect(row('form-admin-app')).toBeTruthy());

    click('registration-add');
    await waitFor(() => expect(goaElement('registration-new-client')).toBeTruthy());
    click('registration-new-client');
    type('registration-new-client-id', 'benefits-portal');
    type('registration-new-client-name', 'Benefits Portal');
    type('registration-new-client-redirect-uris', 'https://benefits.alberta.ca/*');
    click('registration-new-client-create');

    await waitFor(() => expect(goaElement('registration-add-client')?.getAttribute('value')).toBe('benefits-portal'));
    expect(api.createClient).toHaveBeenCalledWith({
      clientId: 'benefits-portal',
      name: 'Benefits Portal',
      redirectUris: ['https://benefits.alberta.ca/*'],
    });
    click('registration-add-continue');

    await waitFor(() => expect(goaElement('registration-new-role')).toBeTruthy());
    type('registration-new-role', 'applicant');
    click('registration-new-role-add');
    await waitFor(() => expect(goaElement('registration-role')).toBeTruthy());
    expect(api.createClientRole).toHaveBeenCalledWith('benefits-portal', 'applicant');
  });

  it('loads the client list when the tab opens, and opens the dialog without waiting for it', async () => {
    const api = createApi();
    render(<ApplicationRegistrationsTab tenantApi={api} />);
    await waitFor(() => expect(row('form-admin-app')).toBeTruthy());
    expect(api.getClients).toHaveBeenCalledTimes(1);

    click('registration-add');

    expect(goaElement('registration-add-modal')).toBeTruthy();
    expect(goaElement('registration-add-client')).toBeTruthy();
    expect(api.getClients).toHaveBeenCalledTimes(1);
  });

  it('loads the client list again after a delete, so the client can be added again', async () => {
    const api = createApi();
    render(<ApplicationRegistrationsTab tenantApi={api} />);
    await waitFor(() => expect(row('form-gateway')).toBeTruthy());

    click('registration-delete-form-gateway');
    click('registration-delete-confirm');

    await waitFor(() => expect(api.getClients).toHaveBeenCalledTimes(2));
  });

  it('keeps the registrations list when the client list cannot load, and shows why in the dialog', async () => {
    const api = createApi();
    api.getClients.mockRejectedValueOnce(
      new Error('Keycloak does not let your account read the clients of this realm.'),
    );
    render(<ApplicationRegistrationsTab tenantApi={api} />);
    await waitFor(() => expect(row('form-admin-app')).toBeTruthy());

    click('registration-add');

    expect(screen.getByText('Keycloak does not let your account read the clients of this realm.')).toBeTruthy();
  });

  it('opens the editor for a registration from its edit button', async () => {
    render(<ApplicationRegistrationsTab tenantApi={createApi()} />);
    await waitFor(() => expect(row('form-admin-app')).toBeTruthy());

    click('registration-edit-form-admin-app');

    expect(screen.getByTestId('registration-editor').textContent).toContain('form-admin-app');
  });

  it('shows a message and no table when the tenant has no registrations', async () => {
    const api = createApi();
    api.list.mockResolvedValueOnce([]);
    render(<ApplicationRegistrationsTab tenantApi={api} />);

    await waitFor(() => expect(screen.getByText('No registrations yet.')).toBeTruthy());
    expect(screen.queryByTestId('registrations-table')).toBeNull();
  });

  it('shows the error message when the list cannot load', async () => {
    const api = createApi();
    api.list.mockRejectedValueOnce(new Error('Not permitted.'));
    render(<ApplicationRegistrationsTab tenantApi={api} />);

    await waitFor(() => expect(screen.getByText('Not permitted.')).toBeTruthy());
  });

  describe('with the core registrations', () => {
    const coreView = (): RegistrationView => ({
      registeringTenantId: 'core',
      tenantScope: { type: 'all' },
      clientId: 'urn:ads:platform:form-app',
      enabled: false,
      roles: {},
      clientRoles: [],
      issues: noIssues,
    });
    const createCoreApi = () => {
      const api = createApi();
      api.list.mockResolvedValue([coreView()]);
      api.listTenants.mockResolvedValue([{ id: 'urn:ads:platform:tenant-service:v2:/tenants/acme', name: 'Acme' }]);
      return api;
    };
    const chooseMode = (value: string) =>
      fireEvent(
        goaElement('registration-mode'),
        new CustomEvent('_change', { detail: { name: 'registration-mode', value } }),
      );

    it('shows the switch with the tenant view first, and loads the core registrations when the admin chooses Core', async () => {
      const tenantApi = createApi();
      const coreApi = createCoreApi();
      render(<ApplicationRegistrationsTab tenantApi={tenantApi} coreApi={coreApi} tenantName="Acme" />);
      await waitFor(() => expect(row('form-admin-app')).toBeTruthy());
      expect(goaElement('registration-mode').getAttribute('value')).toBe('tenant');
      expect(coreApi.list).not.toHaveBeenCalled();

      chooseMode('core');

      await waitFor(() => expect(row('urn:ads:platform:form-app')).toBeTruthy());
      expect(coreApi.listTenants).toHaveBeenCalled();
      expect(screen.getByTestId('registration-scope-urn:ads:platform:form-app').textContent).toBe('All tenants');
    });

    it('names the core realm roles that managing core registrations needs, only in the core view', async () => {
      render(<ApplicationRegistrationsTab tenantApi={createApi()} coreApi={createCoreApi()} tenantName="Acme" />);
      await waitFor(() => expect(row('form-admin-app')).toBeTruthy());
      expect(goaElement('registrations-core-roles')).toBeNull();

      chooseMode('core');

      await waitFor(() => expect(goaElement('registrations-core-roles')).toBeTruthy());
      const text = goaElement('registrations-core-roles').textContent;
      expect(text).toContain('adsp-admin');
      expect(text).toContain('view-clients');
      expect(text).toContain('realm-management');
    });

    it('shows no control to create a client or a role in the core view', async () => {
      const coreApi = createCoreApi();
      render(<ApplicationRegistrationsTab coreApi={coreApi} />);
      await waitFor(() => expect(row('urn:ads:platform:form-app')).toBeTruthy());

      click('registration-add');
      await waitFor(() => expect(goaElement('registration-add-client')).toBeTruthy());
      expect(goaElement('registration-new-client')).toBeNull();
      click('registration-add-cancel');

      click('registration-edit-urn:ads:platform:form-app');
      await waitFor(() => expect(screen.getByTestId('registration-editor')).toBeTruthy());
      expect(goaElement('registration-new-role')).toBeNull();
    });

    it('shows no switch for a tenant admin without a core admin session', async () => {
      render(<ApplicationRegistrationsTab tenantApi={createApi()} />);
      await waitFor(() => expect(row('form-admin-app')).toBeTruthy());
      expect(goaElement('registration-mode')).toBeNull();
      expect(Array.from(document.querySelectorAll('th')).map((th) => th.textContent)).not.toContain('Scope');
    });

    it('opens the core view with no switch for a core admin who is not a tenant admin', async () => {
      const coreApi = createCoreApi();
      render(<ApplicationRegistrationsTab coreApi={coreApi} />);
      await waitFor(() => expect(row('urn:ads:platform:form-app')).toBeTruthy());
      expect(goaElement('registration-mode')).toBeNull();
    });

    it('hides the switch while the editor is open, so the back link comes first, and shows it again after Back', async () => {
      render(<ApplicationRegistrationsTab tenantApi={createApi()} coreApi={createCoreApi()} tenantName="Acme" />);
      await waitFor(() => expect(row('form-admin-app')).toBeTruthy());

      click('registration-edit-form-admin-app');
      await waitFor(() => expect(goaElement('registration-save')).toBeTruthy());
      expect(goaElement('registration-mode')).toBeNull();

      fireEvent.click(screen.getByRole('link', { name: 'Back to application registrations' }));

      await waitFor(() => expect(goaElement('registration-mode')).toBeTruthy());
    });

    it('asks the admin to sign in again when the core session expired', async () => {
      const coreApi = createCoreApi();
      coreApi.list.mockRejectedValue(new CoreSessionExpiredError());
      const onSignIn = jest.fn();
      render(<ApplicationRegistrationsTab coreApi={coreApi} onSignIn={onSignIn} />);

      await waitFor(() => expect(screen.getByText('Your ADSP admin session expired. Sign in again.')).toBeTruthy());
      click('registrations-sign-in');
      expect(onSignIn).toHaveBeenCalled();
    });
  });
});
