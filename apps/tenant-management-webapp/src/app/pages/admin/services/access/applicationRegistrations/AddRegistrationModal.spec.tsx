import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AddRegistrationModal } from './AddRegistrationModal';

const goaElement = (testId: string) =>
  document.querySelector(`[testid="${testId}"], [data-testid="${testId}"]`) as Element;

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
        'No client in this realm can be registered. In Keycloak, create a client with Standard flow on and ' +
          'Service accounts roles off. Then create its client roles.',
      ),
    ).toBeTruthy();
    expect(goaElement('registration-add-client')).toBeNull();
    expect(goaElement('registration-add-continue').getAttribute('disabled')).toBe('true');
  });
});
