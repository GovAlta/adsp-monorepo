import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RegistrationView, TenantCatalogue } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { RegistrationEditor } from './RegistrationEditor';
import { CoreSessionExpiredError } from '@lib/coreSession';
import { RegistrationApi, RegistrationConflictError, RegistrationNotFoundError } from './registrationApi';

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
const check = (testId: string, checked: boolean) =>
  fireEvent(goaElement(testId), new CustomEvent('_change', { detail: { name: testId, checked, value: '' } }));
const choose = (testId: string, value: string) =>
  fireEvent(goaElement(testId), new CustomEvent('_change', { detail: { name: testId, value } }));
const optionLabels = (testId: string) =>
  Array.from(goaElement(testId).querySelectorAll('goa-dropdown-item')).map((item) => item.getAttribute('label'));
const summaryPermissions = () =>
  Array.from(screen.getByTestId('registration-summary').querySelectorAll('li strong')).map((el) => el.textContent);
const text = (testId: string) => screen.getByTestId(testId).textContent;
const codes = (el: Element) => Array.from(el.querySelectorAll('code')).map((code) => code.textContent);

const fileService = 'urn:ads:platform:file-service';
const catalogue: TenantCatalogue = {
  groups: [...formCatalogue().groups, { id: 'files', service: fileService, name: 'Files' }],
  permissions: [
    ...formCatalogue().permissions,
    {
      id: 'file.download',
      name: 'Download files',
      description: 'Download files.',
      service: fileService,
      group: 'files',
      endpoints: [{ method: 'GET', path: '/file/v1/files/:fileId/download' }],
    },
  ],
};
const at = '2026-12-10T22:00:00.000Z';
const noIssues = { clientMissing: false, unknownRoles: [], unknownPermissions: [] };
const view = (overrides: Partial<RegistrationView> = {}): RegistrationView => ({
  registeringTenantId: 'urn:ads:platform:tenant-service:v2:/tenants/a1',
  tenantScope: { type: 'selected', tenantIds: ['urn:ads:platform:tenant-service:v2:/tenants/a1'] },
  clientId: 'form-admin-app',
  clientName: 'Form Admin App',
  enabled: true,
  roles: { 'form-reviewer': ['form.read', 'formSubmission.read', 'file.download'] },
  clientRoles: ['form-reviewer', 'form-auditor'],
  lastChange: { userId: 'u', userName: 'Jane Admin', at },
  issues: noIssues,
  ...overrides,
});

const createApi = (): jest.Mocked<RegistrationApi> => ({
  getCatalogue: jest.fn(),
  getClients: jest.fn(),
  list: jest.fn(),
  create: jest.fn().mockResolvedValue(view()),
  update: jest.fn().mockResolvedValue(view()),
  delete: jest.fn(),
  listTenants: jest.fn().mockResolvedValue([]),
  createClient: jest.fn(),
  createClientRole: jest.fn(async (_clientId: string, name: string) => name),
});
const type = (testId: string, value: string) =>
  fireEvent(goaElement(testId), new CustomEvent('_change', { detail: { name: testId, value } }));
const fieldError = (testId: string) => goaElement(testId).closest('goa-form-item')?.getAttribute('error');

describe('RegistrationEditor', () => {
  it('goes back to the list from a GoA back link, not a button', () => {
    const onDone = jest.fn();
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={onDone} />);

    const back = goaElement('registration-editor-back');
    expect(back.tagName).toBe('GOA-LINK');
    expect(back.getAttribute('leadingicon')).toBe('arrow-back');
    fireEvent.click(screen.getByRole('link', { name: 'Back to application registrations' }));

    expect(onDone).toHaveBeenCalledWith(false);
  });

  it('lists the client roles with their permission counts in the role dropdown', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    expect(optionLabels('registration-role')).toEqual(['form-reviewer (3 permissions)', 'form-auditor (not mapped)']);
  });

  it('shows the permissions of the role chosen in the role dropdown', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    choose('registration-role', 'form-auditor');

    expect(text('registration-selected-count')).toBe('0 of 23 selected');
    expect(summaryPermissions()).toEqual([]);
  });

  it('says what to do when the client has no roles', () => {
    render(
      <RegistrationEditor
        api={createApi()}
        target={{ client: { clientId: 'case-app', roles: [] } }}
        catalogue={catalogue}
        onDone={jest.fn()}
      />,
    );

    expect(
      screen.getByText('This client has no roles yet. Create its roles in Keycloak, then open this page again.'),
    ).toBeTruthy();
    expect(goaElement('registration-role')).toBeNull();
  });

  describe('when the admin can create roles', () => {
    const renderEditor = (api: RegistrationApi, roles: string[] = []) =>
      render(
        <RegistrationEditor
          api={api}
          target={{ client: { clientId: 'case-app', roles } }}
          catalogue={catalogue}
          canCreateRoles={true}
          onDone={jest.fn()}
        />,
      );

    it('shows the add role control in place of the no roles callout', () => {
      renderEditor(createApi());

      expect(goaElement('registration-no-roles').textContent).toBe('This client has no roles yet. Add its first role.');
      expect(goaElement('registration-new-role')).toBeTruthy();
      expect(screen.queryByText(/Create its roles in Keycloak/)).toBeNull();
    });

    it('creates the role and shows it as not mapped in the role dropdown, selected', async () => {
      const api = createApi();
      renderEditor(api);

      type('registration-new-role', 'clerk');
      click('registration-new-role-add');

      await waitFor(() => expect(goaElement('registration-role')).toBeTruthy());
      expect(api.createClientRole).toHaveBeenCalledWith('case-app', 'clerk');
      expect(optionLabels('registration-role')).toEqual(['clerk (not mapped)']);
      expect(goaElement('registration-role').getAttribute('value')).toBe('clerk');
    });

    it('also shows the control next to the roles of a client that has roles', async () => {
      const api = createApi();
      renderEditor(api, ['worker']);

      type('registration-new-role', 'supervisor');
      click('registration-new-role-add');

      await waitFor(() =>
        expect(optionLabels('registration-role')).toEqual(['worker (not mapped)', 'supervisor (not mapped)']),
      );
    });

    it('shows the message of a role name that the client has, and does not call the API', () => {
      const api = createApi();
      renderEditor(api, ['worker']);

      type('registration-new-role', 'worker');
      click('registration-new-role-add');

      expect(fieldError('registration-new-role')).toBe("The client already has the role 'worker'.");
      expect(api.createClientRole).not.toHaveBeenCalled();
    });

    it('shows the message of the API on the field when the create fails', async () => {
      const api = createApi();
      api.createClientRole.mockRejectedValue(
        new Error('Keycloak does not let your account create clients or client roles in this realm.'),
      );
      renderEditor(api);

      type('registration-new-role', 'clerk');
      click('registration-new-role-add');

      await waitFor(() =>
        expect(fieldError('registration-new-role')).toBe(
          'Keycloak does not let your account create clients or client roles in this realm.',
        ),
      );
      expect(goaElement('registration-role')).toBeNull();
    });

    it('asks for a role name before it calls the API', () => {
      const api = createApi();
      renderEditor(api);

      click('registration-new-role-add');

      expect(fieldError('registration-new-role')).toBe('Enter a role name.');
      expect(api.createClientRole).not.toHaveBeenCalled();
    });
  });

  it('shows no add role control when the admin cannot create roles', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    expect(goaElement('registration-new-role')).toBeNull();
  });

  it('says what to do when the client is no longer in the realm', () => {
    const missing = view({ clientRoles: [], issues: { ...noIssues, clientMissing: true } });
    render(
      <RegistrationEditor api={createApi()} target={{ view: missing }} catalogue={catalogue} onDone={jest.fn()} />,
    );

    expect(
      screen.getByText(
        'This client is no longer in the realm. Its registration grants nothing. Delete it from the list.',
      ),
    ).toBeTruthy();
  });

  it('shows the permissions of the selected role for one service, grouped, with the selected count', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    expect(text('registration-selected-count')).toBe('2 of 23 selected');
    expect(goaElement('registration-group-forms')).toBeTruthy();
    expect(goaElement('registration-group-files')).toBeNull();
    expect(goaElement('registration-permission-form.create')).toBeTruthy();
  });

  it('groups the permission checkboxes of each catalogue group under the group name', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    const group = screen.getByRole('group', { name: 'Forms permissions' });

    expect(group.querySelector('[testid="registration-permission-form.read"]')).toBeTruthy();
  });

  it('shows the method and path of each endpoint under its permission', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);
    const checkbox = goaElement('registration-permission-form.read');

    expect(checkbox.querySelector('[slot="description"]').textContent).toContain(
      'View forms. Retrieve existing forms and their associated data.',
    );
    expect(codes(checkbox)).toEqual([
      'GET /form/v1/forms',
      'GET /form/v1/forms/:formId',
      'GET /form/v1/forms/:formId/data',
    ]);
  });

  it('shows a permission without endpoint lines when the catalogue has none for it', () => {
    const withoutEndpoints = {
      ...catalogue,
      permissions: catalogue.permissions.map((permission) => ({ ...permission, endpoints: undefined })),
    } as unknown as TenantCatalogue;
    render(
      <RegistrationEditor
        api={createApi()}
        target={{ view: view() }}
        catalogue={withoutEndpoints}
        onDone={jest.fn()}
      />,
    );

    expect(codes(goaElement('registration-permission-form.read'))).toEqual([]);
  });

  it('lists the role permissions of all services in the summary, and marks unknown ones', () => {
    const withUnknown = view({
      roles: { 'form-reviewer': ['form.read', 'file.download', 'x.gone'] },
      issues: { ...noIssues, unknownPermissions: ['x.gone'] },
    });
    render(
      <RegistrationEditor api={createApi()} target={{ view: withUnknown }} catalogue={catalogue} onDone={jest.fn()} />,
    );

    expect(summaryPermissions()).toEqual(['form.read', 'file.download', 'x.gone']);
    const unknownRow = screen.getByTestId('registration-summary-x.gone');
    expect(unknownRow.querySelector('goa-badge').getAttribute('content')).toBe('Not in catalogue');
    expect(codes(unknownRow)).toEqual([]);
  });

  it('lists the endpoints of each permission of the role in the summary, in all services', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    expect(codes(screen.getByTestId('registration-summary-file.download'))).toEqual([
      'GET /file/v1/files/:fileId/download',
    ]);
    expect(codes(screen.getByTestId('registration-summary-form.read'))).toHaveLength(3);
  });

  it('removes unknown roles and permissions from the warning, which then closes', () => {
    const withUnknown = view({
      roles: { 'form-reviewer': ['form.read', 'x.gone'], ghost: ['form.read'] },
      issues: { ...noIssues, unknownRoles: ['ghost'], unknownPermissions: ['x.gone'] },
    });
    render(
      <RegistrationEditor api={createApi()} target={{ view: withUnknown }} catalogue={catalogue} onDone={jest.fn()} />,
    );
    expect(goaElement('registration-unknown')).toBeTruthy();

    click('registration-remove-unknown');

    expect(goaElement('registration-unknown')).toBeNull();
    expect(summaryPermissions()).toEqual(['form.read']);
  });

  it('disables save and shows the errors while the mappings are not valid', () => {
    const withUnknown = view({
      roles: { 'form-reviewer': ['form.read', 'x.gone'] },
      issues: { ...noIssues, unknownPermissions: ['x.gone'] },
    });
    render(
      <RegistrationEditor api={createApi()} target={{ view: withUnknown }} catalogue={catalogue} onDone={jest.fn()} />,
    );

    expect(goaElement('registration-save').getAttribute('disabled')).toBe('true');
    expect(goaElement('registration-errors').textContent).toContain(
      "Permission 'x.gone' is not in the permission catalogue.",
    );
  });

  it('creates a new registration with its mappings, with the switch off and disabled', async () => {
    const api = createApi();
    const onDone = jest.fn();
    render(
      <RegistrationEditor
        api={api}
        target={{ client: { clientId: 'case-app', roles: ['worker'] } }}
        catalogue={catalogue}
        onDone={onDone}
      />,
    );
    expect(goaElement('registration-enabled').getAttribute('disabled')).toBe('true');
    expect(goaElement('registration-enabled').hasAttribute('checked')).toBe(false);

    check('registration-permission-form.read', true);
    click('registration-save');

    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith({ clientId: 'case-app', roles: { worker: ['form.read'] } }),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(true));
  });

  it('saves an existing registration with the lastChange time it read', async () => {
    const api = createApi();
    render(<RegistrationEditor api={api} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    check('registration-permission-form.create', true);
    check('registration-enabled', false);
    click('registration-save');

    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('form-admin-app', {
        enabled: false,
        roles: { 'form-reviewer': ['form.read', 'formSubmission.read', 'file.download', 'form.create'] },
        expectedLastChangeAt: at,
      }),
    );
  });

  it('checks the box of each permission that the selected role has, and only those', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);
    const checkbox = (id: string) => goaElement(`registration-permission-${id}`);

    expect(checkbox('form.read').getAttribute('checked')).toBe('true');
    expect(checkbox('form.create').hasAttribute('checked')).toBe(false);

    check('registration-permission-form.create', true);
    expect(checkbox('form.create').getAttribute('checked')).toBe('true');
    expect(summaryPermissions()).toContain('form.create');

    check('registration-permission-form.read', false);
    expect(checkbox('form.read').hasAttribute('checked')).toBe(false);
    expect(summaryPermissions()).not.toContain('form.read');
  });

  it('checks the boxes of a whole group when the admin selects all', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    click('registration-group-select-forms');

    expect(goaElement('registration-permission-form.create').getAttribute('checked')).toBe('true');
  });

  it('selects and clears a whole group', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    click('registration-group-select-forms');
    expect(text('registration-selected-count')).toBe('6 of 23 selected');
    click('registration-group-clear-forms');
    expect(text('registration-selected-count')).toBe('1 of 23 selected');
  });

  it('closes with a notice when the registration to save no longer exists', async () => {
    const api = createApi();
    api.update.mockRejectedValueOnce(new RegistrationNotFoundError('Not found.'));
    const onDone = jest.fn();
    render(<RegistrationEditor api={api} target={{ view: view() }} catalogue={catalogue} onDone={onDone} />);

    click('registration-save');

    await waitFor(() => expect(onDone).toHaveBeenCalledWith(false, 'This registration no longer exists.'));
  });

  it('closes with a notice when the registration to reload no longer exists', async () => {
    const api = createApi();
    api.update.mockRejectedValueOnce(new RegistrationConflictError('Changed.'));
    api.list.mockResolvedValueOnce([]);
    const onDone = jest.fn();
    render(<RegistrationEditor api={api} target={{ view: view() }} catalogue={catalogue} onDone={onDone} />);

    click('registration-save');
    await waitFor(() => expect(goaElement('registration-reload')).toBeTruthy());
    click('registration-reload');

    await waitFor(() => expect(onDone).toHaveBeenCalledWith(false, 'This registration no longer exists.'));
  });

  it('tells the admin to reload on a conflict, and reloads the registration', async () => {
    const api = createApi();
    api.update.mockRejectedValueOnce(
      new RegistrationConflictError(
        "The application registration of client 'form-admin-app' changed after it was read.",
      ),
    );
    api.list.mockResolvedValueOnce([
      view({
        roles: { 'form-reviewer': ['form.read'] },
        lastChange: { userId: 'v', userName: 'Other', at: '2026-12-11T09:00:00.000Z' },
      }),
    ]);
    render(<RegistrationEditor api={api} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    click('registration-save');
    await waitFor(() =>
      expect(
        screen.getByText("The application registration of client 'form-admin-app' changed after it was read."),
      ).toBeTruthy(),
    );
    click('registration-reload');

    await waitFor(() => expect(text('registration-selected-count')).toBe('1 of 23 selected'));
    click('registration-save');
    await waitFor(() =>
      expect(api.update).toHaveBeenLastCalledWith(
        'form-admin-app',
        expect.objectContaining({ expectedLastChangeAt: '2026-12-11T09:00:00.000Z' }),
      ),
    );
  });

  it('shows the API message of a conflict on create, with no Reload button', async () => {
    const api = createApi();
    const message = "Client 'case-app' has another registration that applies in all tenants.";
    api.create.mockRejectedValueOnce(new RegistrationConflictError(message));
    render(
      <RegistrationEditor
        api={api}
        target={{ client: { clientId: 'case-app', roles: ['worker'] } }}
        catalogue={catalogue}
        onDone={jest.fn()}
      />,
    );

    click('registration-save');

    await waitFor(() => expect(screen.getByText(message)).toBeTruthy());
    expect(goaElement('registration-reload')).toBeNull();
  });

  describe('for a core registration', () => {
    const tenants = [{ id: 'urn:ads:platform:tenant-service:v2:/tenants/a1', name: 'Acme' }];

    it('creates the registration with a scope of no tenants until the admin adds one', async () => {
      const api = createApi();
      render(
        <RegistrationEditor
          api={api}
          target={{ client: { clientId: 'urn:ads:platform:form-app', roles: ['worker'] } }}
          catalogue={catalogue}
          tenants={tenants}
          onDone={jest.fn()}
        />,
      );
      expect(goaElement('registration-scope')).toBeTruthy();

      click('registration-save');

      await waitFor(() =>
        expect(api.create).toHaveBeenCalledWith({
          clientId: 'urn:ads:platform:form-app',
          roles: {},
          tenantScope: { type: 'selected', tenantIds: [] },
        }),
      );
    });

    it('saves the scope that the admin chose with the update', async () => {
      const api = createApi();
      render(
        <RegistrationEditor
          api={api}
          target={{ view: view({ tenantScope: { type: 'selected', tenantIds: [] } }) }}
          catalogue={catalogue}
          tenants={tenants}
          onDone={jest.fn()}
        />,
      );

      choose('registration-scope', 'all');
      click('registration-save');

      await waitFor(() =>
        expect(api.update).toHaveBeenCalledWith(
          'form-admin-app',
          expect.objectContaining({ tenantScope: { type: 'all' } }),
        ),
      );
    });
  });

  it('shows no scope control and sends no scope for a tenant registration', async () => {
    const api = createApi();
    render(<RegistrationEditor api={api} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);
    expect(goaElement('registration-scope')).toBeNull();

    click('registration-save');

    await waitFor(() => expect(api.update).toHaveBeenCalled());
    expect(api.update.mock.calls[0][1]).not.toHaveProperty('tenantScope');
  });

  it('asks the admin to sign in again when the core session expired during a save', async () => {
    const api = createApi();
    api.update.mockRejectedValueOnce(new CoreSessionExpiredError());
    const onSignIn = jest.fn();
    render(
      <RegistrationEditor
        api={api}
        target={{ view: view() }}
        catalogue={catalogue}
        tenants={[]}
        onSignIn={onSignIn}
        onDone={jest.fn()}
      />,
    );

    click('registration-save');

    await waitFor(() =>
      expect(screen.getByText('Your ADSP admin session expired. Sign in again, then save.')).toBeTruthy(),
    );
    click('registration-sign-in');
    expect(onSignIn).toHaveBeenCalled();
  });

  it('shows an overlap on update under a heading that does not say the registration changed', async () => {
    const api = createApi();
    const message = "Client 'form-admin-app' has another registration that applies in all tenants.";
    api.update.mockRejectedValueOnce(new RegistrationConflictError(message));
    render(<RegistrationEditor api={api} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    click('registration-save');

    await waitFor(() => expect(screen.getByText(message)).toBeTruthy());
    expect(goaElement('registration-conflict').getAttribute('heading')).toBe('The registration was not saved');
    expect(goaElement('registration-reload')).toBeTruthy();
  });
});
