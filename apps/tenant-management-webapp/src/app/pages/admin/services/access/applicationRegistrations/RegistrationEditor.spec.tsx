import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RegistrationView, TenantCatalogue } from '@core-services/permission-catalogue';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { RegistrationEditor } from './RegistrationEditor';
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
const text = (testId: string) => screen.getByTestId(testId).textContent;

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
    },
  ],
};
const at = '2026-12-10T22:00:00.000Z';
const noIssues = { clientMissing: false, unknownRoles: [], unknownPermissions: [] };
const view = (overrides: Partial<RegistrationView> = {}): RegistrationView => ({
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
});

describe('RegistrationEditor', () => {
  it('lists the client roles with their permission counts', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    expect(text('registration-role-form-reviewer')).toContain('3 permissions');
    expect(text('registration-role-form-auditor')).toContain('Not mapped');
  });

  it('shows the permissions of the selected role for one service, grouped, with the selected count', () => {
    render(<RegistrationEditor api={createApi()} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    expect(text('registration-selected-count')).toBe('2 of 23 selected');
    expect(goaElement('registration-group-forms')).toBeTruthy();
    expect(goaElement('registration-group-files')).toBeNull();
    expect(goaElement('registration-permission-form.read').getAttribute('checked')).toBe('true');
    expect(goaElement('registration-permission-form.create').hasAttribute('checked')).toBe(false);
  });

  it('lists the role permissions of all services in the summary, and marks unknown ones', () => {
    const withUnknown = view({
      roles: { 'form-reviewer': ['form.read', 'file.download', 'x.gone'] },
      issues: { ...noIssues, unknownPermissions: ['x.gone'] },
    });
    render(
      <RegistrationEditor api={createApi()} target={{ view: withUnknown }} catalogue={catalogue} onDone={jest.fn()} />,
    );

    const summary = text('registration-summary');
    expect(summary).toContain('form.read');
    expect(summary).toContain('file.download');
    expect(summary).toContain('x.gone · not in catalogue');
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
    expect(text('registration-summary')).not.toContain('x.gone');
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
    api.update.mockRejectedValueOnce(new RegistrationConflictError('Changed.'));
    api.list.mockResolvedValueOnce([
      view({
        roles: { 'form-reviewer': ['form.read'] },
        lastChange: { userId: 'v', userName: 'Other', at: '2026-12-11T09:00:00.000Z' },
      }),
    ]);
    render(<RegistrationEditor api={api} target={{ view: view() }} catalogue={catalogue} onDone={jest.fn()} />);

    click('registration-save');
    await waitFor(() =>
      expect(screen.getByText('Someone else saved this registration. Reload it to see their changes.')).toBeTruthy(),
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
});
