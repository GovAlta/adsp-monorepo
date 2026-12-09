import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import { GroupModal } from './GroupModal';

const goaElement = (testId: string) =>
  document.querySelector(`[testid="${testId}"], [data-testid="${testId}"]`) as Element;
const change = (testId: string, value: string) =>
  fireEvent(goaElement(testId), new CustomEvent('_change', { detail: { name: testId, value } }));
const click = (testId: string) => fireEvent(goaElement(testId), new CustomEvent('_click'));

describe('GroupModal', () => {
  const group = { id: 'forms', service: 'urn:ads:platform:form-service', name: 'Forms' };

  it('shows the service read-only when editing', () => {
    render(<GroupModal group={group} onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(goaElement('group-service').getAttribute('readonly')).toBe('true');
  });

  it('saves the entered group with the original key when editing', () => {
    const onSave = jest.fn();
    render(<GroupModal group={group} onSave={onSave} onCancel={jest.fn()} />);

    change('group-name', 'Form instances');
    change('group-description', 'Permissions associated with forms.');
    click('group-save');

    expect(onSave).toHaveBeenCalledWith(
      { ...group, name: 'Form instances', description: 'Permissions associated with forms.' },
      { service: group.service, id: group.id },
    );
  });

  it('saves a new group without an original key', () => {
    const onSave = jest.fn();
    render(<GroupModal onSave={onSave} onCancel={jest.fn()} />);

    change('group-id', 'archives');
    change('group-service', 'urn:ads:platform:form-service');
    change('group-name', 'Archives');
    click('group-save');

    expect(onSave).toHaveBeenCalledWith(
      { id: 'archives', service: 'urn:ads:platform:form-service', name: 'Archives' },
      undefined,
    );
  });
});
