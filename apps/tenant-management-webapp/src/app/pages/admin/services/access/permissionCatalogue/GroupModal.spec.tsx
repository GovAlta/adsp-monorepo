import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import { GroupModal } from './GroupModal';

const goaElement = (testId: string) =>
  document.querySelector(`[testid="${testId}"], [data-testid="${testId}"]`) as Element;
const change = (testId: string, value: string) =>
  fireEvent(goaElement(testId), new CustomEvent('_change', { detail: { name: testId, value } }));
const click = (testId: string) => fireEvent(goaElement(testId), new CustomEvent('_click'));
const idHint = () => goaElement('group-id').closest('goa-form-item')?.getAttribute('helptext');
const requirement = (testId: string) => goaElement(testId).closest('goa-form-item')?.getAttribute('requirement');
const fieldError = (testId: string) => goaElement(testId).closest('goa-form-item')?.getAttribute('error');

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

    change('group-name', 'Archives');
    change('group-service', 'urn:ads:platform:form-service');
    click('group-save');

    expect(onSave).toHaveBeenCalledWith(
      { id: 'archives', service: 'urn:ads:platform:form-service', name: 'Archives' },
      undefined,
    );
  });

  it('marks the name and service as required and the description as optional', () => {
    render(<GroupModal onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(requirement('group-name')).toBe('required');
    expect(requirement('group-service')).toBe('required');
    expect(requirement('group-description')).toBe('optional');
  });

  it('shows each error of the saved group on its field and no callout', () => {
    render(
      <GroupModal
        error={{
          message: 'The permission catalogue is not valid.',
          errors: [
            { path: 'groups[5].service', message: "'service' is required." },
            {
              path: 'groups[5].id',
              message: "Group ID 'forms' is used more than once for service urn:ads:platform:form-service.",
            },
          ],
          entryPath: 'groups[5]',
        }}
        onSave={jest.fn()}
        onCancel={jest.fn()}
      />,
    );

    expect(fieldError('group-service')).toBe("'service' is required.");
    expect(fieldError('group-id')).toBe(
      "Group ID 'forms' is used more than once for service urn:ads:platform:form-service.",
    );
    expect(goaElement('catalogue-save-error')).toBeNull();
  });

  it('shows the name field before the ID field', () => {
    render(<GroupModal onSave={jest.fn()} onCancel={jest.fn()} />);

    expect(goaElement('group-name').compareDocumentPosition(goaElement('group-id'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('derives a read-only ID from the name of a new group', () => {
    render(<GroupModal onSave={jest.fn()} onCancel={jest.fn()} />);

    change('group-name', 'PDF generation');

    expect(goaElement('group-id').getAttribute('value')).toBe('pdf-generation');
    expect(goaElement('group-id').getAttribute('disabled')).toBe('true');
    expect(idHint()).toBeNull();
  });

  it('keeps the ID when the name changes while editing', () => {
    const onSave = jest.fn();
    render(<GroupModal group={group} onSave={onSave} onCancel={jest.fn()} />);

    change('group-name', 'Form instances');
    click('group-save');

    expect(goaElement('group-id').getAttribute('value')).toBe('forms');
    expect(onSave.mock.calls[0][0].id).toBe('forms');
    expect(idHint()).toBeNull();
  });

  it('gives every field a bottom margin', () => {
    render(<GroupModal onSave={jest.fn()} onCancel={jest.fn()} />);

    const items = Array.from(document.querySelectorAll('goa-form-item'));
    expect(items).toHaveLength(4);
    expect(items.map((item) => item.getAttribute('mb'))).toEqual(['s', 's', 's', 's']);
  });
});
