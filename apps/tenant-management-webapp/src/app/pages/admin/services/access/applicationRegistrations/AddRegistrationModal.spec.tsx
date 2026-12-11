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
    render(<AddRegistrationModal clients={clients} onCancel={jest.fn()} onContinue={jest.fn()} />);

    expect(goaElement('registration-add-client').getAttribute('filterable')).toBe('true');
  });

  it('continues with the selected client', () => {
    const onContinue = jest.fn();
    render(<AddRegistrationModal clients={clients} onCancel={jest.fn()} onContinue={onContinue} />);

    fireEvent(
      goaElement('registration-add-client'),
      new CustomEvent('_change', { detail: { name: 'client', value: 'intake-portal' } }),
    );
    fireEvent(goaElement('registration-add-continue'), new CustomEvent('_click'));

    expect(onContinue).toHaveBeenCalledWith(clients[1]);
  });

  it('shows that the client list is loading', () => {
    render(<AddRegistrationModal onCancel={jest.fn()} onContinue={jest.fn()} />);

    expect(goaElement('registration-add-loading')).toBeTruthy();
    expect(goaElement('registration-add-client')).toBeNull();
    expect(goaElement('registration-add-continue').getAttribute('disabled')).toBe('true');
  });

  it('shows why the client list could not load', () => {
    render(<AddRegistrationModal error="Try again in a few minutes." onCancel={jest.fn()} onContinue={jest.fn()} />);

    expect(screen.getByText('Try again in a few minutes.')).toBeTruthy();
    expect(goaElement('registration-add-client')).toBeNull();
  });

  it('says that no client can be registered when the list is empty', () => {
    render(<AddRegistrationModal clients={[]} onCancel={jest.fn()} onContinue={jest.fn()} />);

    expect(
      screen.getByText('No client in this realm can be registered. Create the client and its roles in Keycloak first.'),
    ).toBeTruthy();
    expect(goaElement('registration-add-client')).toBeNull();
    expect(goaElement('registration-add-continue').getAttribute('disabled')).toBe('true');
  });
});
