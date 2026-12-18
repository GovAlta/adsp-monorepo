import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AddRegistrationModal } from './AddRegistrationModal';
import { RegistrationConflictError, RegistrationValidationError } from './registrationApi';

const goaElement = (testId: string) =>
  document.querySelector(`[testid="${testId}"], [data-testid="${testId}"]`) as Element;
const click = (testId: string) => fireEvent(goaElement(testId), new CustomEvent('_click'));
const type = (testId: string, value: string) =>
  fireEvent(goaElement(testId), new CustomEvent('_change', { detail: { name: testId, value } }));
const fieldError = (testId: string) => goaElement(testId).closest('goa-form-item')?.getAttribute('error');

describe('AddRegistrationModal', () => {
  const clients = [
    { clientId: 'case-app', roles: ['worker'] },
    { clientId: 'intake-portal', name: 'Intake Portal', roles: ['applicant'] },
  ];

  it('lets the admin search the client list', () => {
    render(<AddRegistrationModal mode="tenant" clients={clients} onCancel={jest.fn()} onContinue={jest.fn()} />);

    expect(goaElement('registration-add-client').getAttribute('filterable')).toBe('true');
  });

  it('tells the admin which Keycloak settings put a client in the list', () => {
    render(<AddRegistrationModal mode="tenant" clients={clients} onCancel={jest.fn()} onContinue={jest.fn()} />);

    expect(document.querySelector('goa-form-item').getAttribute('helptext')).toBe(
      'The list shows only clients that have Standard flow or Implicit flow on and Service accounts roles off in ' +
        "Keycloak. It does not show Keycloak's built-in clients, clients that ADSP creates or clients that have a " +
        'registration.',
    );
  });

  it('tells a core admin that the list shows only clients with reserved IDs', () => {
    render(<AddRegistrationModal mode="core" clients={clients} onCancel={jest.fn()} onContinue={jest.fn()} />);

    expect(document.querySelector('goa-form-item').getAttribute('helptext')).toBe(
      'The list shows only clients that have Standard flow or Implicit flow on and Service accounts roles off in ' +
        'Keycloak, and that have a client ID reserved for ADSP platform apps, such as an ID that starts with ' +
        "urn:ads:platform:. It does not show Keycloak's built-in clients or clients that have a registration.",
    );
  });

  it('tells a core admin to create the client with its reserved ID when the list is empty', () => {
    render(<AddRegistrationModal mode="core" clients={[]} onCancel={jest.fn()} onContinue={jest.fn()} />);

    expect(
      screen.getByText(
        'No platform app client in the core realm can be registered. In Keycloak, create the client with its ' +
          'reserved client ID, such as urn:ads:platform:form-app, with Standard flow on and Service accounts roles ' +
          'off. Then create its client roles.',
      ),
    ).toBeTruthy();
  });

  it('continues with the selected client', () => {
    const onContinue = jest.fn();
    render(<AddRegistrationModal mode="tenant" clients={clients} onCancel={jest.fn()} onContinue={onContinue} />);

    fireEvent(
      goaElement('registration-add-client'),
      new CustomEvent('_change', { detail: { name: 'client', value: 'intake-portal' } }),
    );
    fireEvent(goaElement('registration-add-continue'), new CustomEvent('_click'));

    expect(onContinue).toHaveBeenCalledWith(clients[1]);
  });

  it('shows that the client list is loading', () => {
    render(<AddRegistrationModal mode="tenant" onCancel={jest.fn()} onContinue={jest.fn()} />);

    expect(goaElement('registration-add-loading')).toBeTruthy();
    expect(goaElement('registration-add-client')).toBeNull();
    expect(goaElement('registration-add-continue').getAttribute('disabled')).toBe('true');
  });

  it('shows why the client list could not load', () => {
    render(
      <AddRegistrationModal
        mode="tenant"
        error="Try again in a few minutes."
        onCancel={jest.fn()}
        onContinue={jest.fn()}
      />,
    );

    expect(screen.getByText('Try again in a few minutes.')).toBeTruthy();
    expect(goaElement('registration-add-client')).toBeNull();
  });

  it('says that no client can be registered when the list is empty', () => {
    render(<AddRegistrationModal mode="tenant" clients={[]} onCancel={jest.fn()} onContinue={jest.fn()} />);

    expect(
      screen.getByText(
        'No client in this realm can be registered. Create a new client, or create one in Keycloak with Standard ' +
          'flow on and Service accounts roles off.',
      ),
    ).toBeTruthy();
    expect(goaElement('registration-add-client')).toBeNull();
    expect(goaElement('registration-add-continue').getAttribute('disabled')).toBe('true');
  });

  describe('create a new client', () => {
    const created = { clientId: 'benefits-portal', name: 'Benefits Portal', roles: [] };
    const fill = ({ clientId = 'benefits-portal', name = 'Benefits Portal', redirectUris = '' } = {}) => {
      click('registration-new-client');
      type('registration-new-client-id', clientId);
      type('registration-new-client-name', name);
      type('registration-new-client-redirect-uris', redirectUris);
    };

    it('shows no create control when the admin cannot create clients', () => {
      render(<AddRegistrationModal mode="core" clients={clients} onCancel={jest.fn()} onContinue={jest.fn()} />);

      expect(goaElement('registration-new-client')).toBeNull();
    });

    it('keeps the client dropdown as the first choice', () => {
      render(
        <AddRegistrationModal
          mode="tenant"
          clients={clients}
          onCreateClient={jest.fn()}
          onCancel={jest.fn()}
          onContinue={jest.fn()}
        />,
      );

      expect(goaElement('registration-add-client')).toBeTruthy();
      expect(goaElement('registration-new-client-id')).toBeNull();
    });

    it('creates the client with one redirect URI on each line, then shows it as the selected client', async () => {
      const onCreateClient = jest.fn().mockResolvedValue(created);
      const onContinue = jest.fn();
      const { rerender } = render(
        <AddRegistrationModal
          mode="tenant"
          clients={clients}
          onCreateClient={onCreateClient}
          onCancel={jest.fn()}
          onContinue={onContinue}
        />,
      );

      fill({ redirectUris: 'https://benefits.alberta.ca/*\n\n  http://localhost:3000/*  ' });
      click('registration-new-client-create');

      await waitFor(() => expect(goaElement('registration-add-client')).toBeTruthy());
      expect(onCreateClient).toHaveBeenCalledWith({
        clientId: 'benefits-portal',
        name: 'Benefits Portal',
        redirectUris: ['https://benefits.alberta.ca/*', 'http://localhost:3000/*'],
      });
      rerender(
        <AddRegistrationModal
          mode="tenant"
          clients={[...clients, created]}
          onCreateClient={onCreateClient}
          onCancel={jest.fn()}
          onContinue={onContinue}
        />,
      );
      expect(goaElement('registration-add-client').getAttribute('value')).toBe('benefits-portal');
      click('registration-add-continue');
      expect(onContinue).toHaveBeenCalledWith(created);
    });

    it('shows the errors on the fields, and does not create the client', () => {
      const onCreateClient = jest.fn();
      render(
        <AddRegistrationModal
          mode="tenant"
          clients={clients}
          onCreateClient={onCreateClient}
          onCancel={jest.fn()}
          onContinue={jest.fn()}
        />,
      );

      fill({ clientId: '', name: '', redirectUris: '/callback' });
      click('registration-new-client-create');

      expect(fieldError('registration-new-client-id')).toBe('Enter a client ID.');
      expect(fieldError('registration-new-client-name')).toBe('Enter a name.');
      expect(fieldError('registration-new-client-redirect-uris')).toBe(
        "'/callback' is not a valid redirect URI. Enter an http or https URL. Only the last character can be *.",
      );
      expect(onCreateClient).not.toHaveBeenCalled();
    });

    it('shows a conflict on the client ID field', async () => {
      const onCreateClient = jest
        .fn()
        .mockRejectedValue(new RegistrationConflictError("A client with the ID 'benefits-portal' already exists."));
      render(
        <AddRegistrationModal
          mode="tenant"
          clients={clients}
          onCreateClient={onCreateClient}
          onCancel={jest.fn()}
          onContinue={jest.fn()}
        />,
      );

      fill({ redirectUris: 'https://benefits.alberta.ca/*' });
      click('registration-new-client-create');

      await waitFor(() =>
        expect(fieldError('registration-new-client-id')).toBe("A client with the ID 'benefits-portal' already exists."),
      );
      expect(goaElement('registration-new-client-create')).toBeTruthy();
    });

    it('shows the field errors of the API, such as a reserved client ID', async () => {
      const message =
        "The client ID 'urn:ads:platform:x' is reserved for Keycloak or ADSP platform apps. Use a different client ID.";
      const onCreateClient = jest
        .fn()
        .mockRejectedValue(
          new RegistrationValidationError('The client is not valid.', [{ path: 'clientId', message }]),
        );
      render(
        <AddRegistrationModal
          mode="tenant"
          clients={clients}
          onCreateClient={onCreateClient}
          onCancel={jest.fn()}
          onContinue={jest.fn()}
        />,
      );

      fill({ clientId: 'urn:ads:platform:x', redirectUris: 'https://benefits.alberta.ca/*' });
      click('registration-new-client-create');

      await waitFor(() => expect(fieldError('registration-new-client-id')).toBe(message));
    });

    it('shows other errors above the form', async () => {
      const onCreateClient = jest
        .fn()
        .mockRejectedValue(new Error('Keycloak does not let your account create clients or client roles.'));
      render(
        <AddRegistrationModal
          mode="tenant"
          clients={clients}
          onCreateClient={onCreateClient}
          onCancel={jest.fn()}
          onContinue={jest.fn()}
        />,
      );

      fill({ redirectUris: 'https://benefits.alberta.ca/*' });
      click('registration-new-client-create');

      await waitFor(() =>
        expect(screen.getByText('Keycloak does not let your account create clients or client roles.')).toBeTruthy(),
      );
    });

    it('goes back to the client dropdown', () => {
      render(
        <AddRegistrationModal
          mode="tenant"
          clients={clients}
          onCreateClient={jest.fn()}
          onCancel={jest.fn()}
          onContinue={jest.fn()}
        />,
      );

      click('registration-new-client');
      click('registration-new-client-back');

      expect(goaElement('registration-add-client')).toBeTruthy();
    });

    it('offers to create a client when no client can be registered', () => {
      render(
        <AddRegistrationModal
          mode="tenant"
          clients={[]}
          onCreateClient={jest.fn()}
          onCancel={jest.fn()}
          onContinue={jest.fn()}
        />,
      );

      expect(goaElement('registration-add-none')).toBeTruthy();
      expect(goaElement('registration-new-client')).toBeTruthy();
    });
  });
});
