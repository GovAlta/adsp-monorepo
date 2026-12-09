import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import { formCatalogue } from '@core-services/permission-catalogue/testing';
import { PermissionModal } from './PermissionModal';

const goaElement = (testId: string) =>
  document.querySelector(`[testid="${testId}"], [data-testid="${testId}"]`) as Element;
const change = (testId: string, value: string) =>
  fireEvent(goaElement(testId), new CustomEvent('_change', { detail: { name: testId, value } }));
const click = (testId: string) => fireEvent(goaElement(testId), new CustomEvent('_click'));

describe('PermissionModal', () => {
  it('shows the ID read-only when editing', () => {
    const catalogue = formCatalogue();
    render(<PermissionModal catalogue={catalogue} permission={catalogue.permissions[4]} onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(goaElement('permission-id').getAttribute('readonly')).toBe('true');
  });

  it('lets the ID be entered for a new permission', () => {
    render(<PermissionModal catalogue={formCatalogue()} onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(goaElement('permission-id').getAttribute('readonly')).not.toBe('true');
  });

  it('saves the entered permission', () => {
    const onSave = jest.fn();
    render(<PermissionModal catalogue={formCatalogue()} onSave={onSave} onCancel={jest.fn()} />);

    change('permission-id', 'form.archive');
    change('permission-name', 'Archive forms');
    change('permission-description', 'Archive existing forms.');
    change('permission-service', 'urn:ads:platform:form-service');
    change('permission-group', 'forms');
    change('endpoint-method-0', 'POST');
    change('endpoint-path-0', '/form/v1/forms/:formId/archive');
    click('permission-save');

    expect(onSave).toHaveBeenCalledWith(
      {
        id: 'form.archive',
        name: 'Archive forms',
        description: 'Archive existing forms.',
        service: 'urn:ads:platform:form-service',
        group: 'forms',
        endpoints: [{ method: 'POST', path: '/form/v1/forms/:formId/archive' }],
      },
      undefined,
    );
  });

  it('adds and removes endpoint rows', () => {
    const onSave = jest.fn();
    const catalogue = formCatalogue();
    render(<PermissionModal catalogue={catalogue} permission={catalogue.permissions[4]} onSave={onSave} onCancel={jest.fn()} />);

    click('endpoint-add');
    change('endpoint-path-3', '/form/v1/forms/:formId/history');
    click('endpoint-remove-0');
    click('permission-save');

    expect(onSave.mock.calls[0][0].endpoints).toEqual([
      { method: 'GET', path: '/form/v1/forms/:formId' },
      { method: 'GET', path: '/form/v1/forms/:formId/data' },
      { method: 'GET', path: '/form/v1/forms/:formId/history' },
    ]);
    expect(onSave.mock.calls[0][1]).toBe('form.read');
  });

  it('shows the save error and a sign-in button when asked', () => {
    const onSignIn = jest.fn();
    render(
      <PermissionModal
        catalogue={formCatalogue()}
        error={{ message: 'Your ADSP admin session expired. Sign in again, then save.', signIn: true }}
        onSave={jest.fn()}
        onCancel={jest.fn()}
        onSignIn={onSignIn}
      />,
    );

    expect(document.body.textContent).toContain('Your ADSP admin session expired. Sign in again, then save.');
    click('catalogue-sign-in');
    expect(onSignIn).toHaveBeenCalled();
  });
});
