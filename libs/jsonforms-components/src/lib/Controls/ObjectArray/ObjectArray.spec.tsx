import { ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ObjectArrayControl, NonEmptyCellComponent } from './ObjectListControl';
import { ControlElement, ArrayTranslations, JsonSchema7 } from '@jsonforms/core';
import { JsonFormContext } from '../../Context';
import { JsonFormsDispatch, useJsonForms } from '@jsonforms/react';
import { ReviewRenderProvider } from '../../Context/ReviewRenderContext';
jest.mock('@jsonforms/react');

const mockUISchema: ControlElement = {
  type: 'Control',
  scope: '#/properties/comments',
};

const sharedProps = {
  enabled: true,
  errors: '',
  cells: [],
  renders: [],
  schema: {
    type: 'object',
    properties: {
      date: {
        type: 'string',
        format: 'date',
      },
      message: {
        type: 'string',
        maxLength: 5,
      },
      enum: {
        type: 'string',
        enum: ['foo', 'bar'],
      },
    },
  },
};

const rootSchema = {
  type: 'object',
  properties: {
    comments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: {
            type: 'string',
            format: 'date',
          },
          message: {
            type: 'string',
            maxLength: 5,
          },
          enum: {
            type: 'string',
            enum: ['foo', 'bar'],
          },
        },
      },
    },
  },
};

const mockTranslations: ArrayTranslations = {
  addTooltip: 'Add to Comments',
  addAriaLabel: 'Add to Comments button',
  removeTooltip: 'Delete',
  removeAriaLabel: 'Delete button',
  upAriaLabel: 'Move item up',
  up: 'Up',
  down: 'Down',
  downAriaLabel: 'Move item down',
  noDataMessage: 'No data',
  noSelection: 'No selection',
  deleteDialogTitle: 'Confirm Deletion',
  deleteDialogMessage: 'Are you sure you want to delete the selected entry?',
  deleteDialogAccept: 'Yes',
  deleteDialogDecline: 'No',
};

const baseMockProps = {
  ...sharedProps,
  addItems: jest.fn(),
  config: {},
  data: 0,
  description: 'mock object array list',
  handleChange: jest.fn(),
  id: '#/properties/comments',
  label: 'Comments',
  minItems: undefined,
  moveDown: jest.fn(),
  moveUp: jest.fn(),
  openDeleteDialog: jest.fn(),
  path: 'dependant',
  removeItems: jest.fn(),
  rootSchema: rootSchema,
  uischema: mockUISchema,
  visible: true,
  translations: mockTranslations,
  addItem: jest.fn(),
};
describe('Object List component', () => {
  const reviewProps = {
    ...baseMockProps,
    data: [{ date: '2026-01-01', message: 'Hi' }],
    isStepperReview: true,
    uischema: { ...mockUISchema, options: { stepId: 0 } },
  };

  it('renders a Change button in review by default', async () => {
    (useJsonForms as jest.Mock).mockReturnValue({
      core: { schema: rootSchema, errors: [] },
      cells: [],
      renderers: [],
    });

    render(
      <table>
        <tbody>
          <ObjectArrayControl {...reviewProps} isTableReview={true} />
        </tbody>
      </table>,
    );

    expect(screen.getByText('Change')).toBeInTheDocument();
  });

  it('does not render a Change button in review when the host turns change buttons off', async () => {
    (useJsonForms as jest.Mock).mockReturnValue({
      core: { schema: rootSchema, errors: [] },
      cells: [],
      renderers: [],
    });

    render(
      <JsonFormContext.Provider value={{ showChangeButtons: false }}>
        <table>
          <tbody>
            <ObjectArrayControl {...reviewProps} isTableReview={true} />
          </tbody>
        </table>
      </JsonFormContext.Provider>,
    );

    expect(screen.queryByText('Change')).not.toBeInTheDocument();
    expect(screen.getByText('Comments')).toBeInTheDocument();
  });

  it('Can render the object array component', async () => {
    render(<ObjectArrayControl {...baseMockProps} />);
    const ObjectListWrapper = screen.getByTestId('jsonforms-object-list-wrapper');
    expect(ObjectListWrapper).toBeTruthy();
  });

  it('shows the object array list when the toolbar add button is clicked from an empty array', async () => {
    (useJsonForms as jest.Mock).mockReturnValue({
      core: { schema: rootSchema, errors: [] },
      cells: [],
      renderers: [],
    });
    const handleChange = jest.fn();
    const props = {
      ...baseMockProps,
      data: [],
      handleChange,
    };

    const { baseElement } = render(<ObjectArrayControl {...props} />);
    const addButton = baseElement.querySelector('goa-button');

    fireEvent(
      addButton!,
      new CustomEvent('_click', {
        bubbles: true,
      }),
    );

    expect(handleChange).toHaveBeenCalledWith('dependant', [{}]);
    await waitFor(() => expect(baseElement.querySelector('goa-input')).toBeInTheDocument());
  });

  it('Can render components with defined layout in the not empty cell', async () => {
    const props = {
      ...sharedProps,
      isValid: true,
      errors: {},
      rowPath: 'comments.0',
      data: undefined,
      uischema: {
        type: 'VerticalLayout',
        elements: [
          {
            type: 'Control',
            scope: '#/properties/comments',
            elements: [
              {
                type: 'VerticalLayout',
                elements: [
                  {
                    type: 'Control',
                    scope: '#/properties/mock-one',
                  },
                ],
              },
            ],
          },
        ],
      },
    };

    render(<NonEmptyCellComponent openDeleteDialog={() => {}} handleChange={() => {}} {...props} />);

    expect(JsonFormsDispatch).toHaveBeenCalledTimes(1);
  });

  it('Can render components without layout in the not empty cell', async () => {
    const props = {
      ...sharedProps,
      isValid: true,
      errors: {},
      rowPath: 'comments.0',
      data: undefined,
      uischema: {
        type: 'VerticalLayout',
        elements: [
          {
            type: 'Control',
            scope: '#/properties/comments',
            elements: [
              {
                type: 'Control',
                scope: '#/properties/mock-one',
              },
            ],
          },
        ],
      },
    };

    render(<NonEmptyCellComponent openDeleteDialog={() => {}} handleChange={() => {}} {...props} />);

    expect(JsonFormsDispatch).toHaveBeenCalledTimes(2);
  });

  it('omits properties without a detail control from the review', () => {
    const { queryByTestId } = render(
      <NonEmptyCellComponent
        openDeleteDialog={() => {}}
        handleChange={() => {}}
        schema={{
          type: 'object',
          properties: { firstName: { type: 'string' }, confirmPrimaryContact: { type: 'boolean' } },
        }}
        rowPath="applicants"
        enabled={true}
        isInReview={true}
        isValid={true}
        count={1}
        data={
          [{ firstName: 'Bob', confirmPrimaryContact: true }] as unknown as ComponentProps<
            typeof NonEmptyCellComponent
          >['data']
        }
        errors={[]}
        uischema={{
          type: 'Control',
          scope: '#/properties/applicants',
          options: {
            detail: {
              type: 'VerticalLayout',
              elements: [{ type: 'Control', scope: '#/properties/firstName' }],
            },
          },
        }}
      />,
    );

    expect(queryByTestId('#/properties/firstName-input-0-row')).toBeTruthy();
    expect(queryByTestId('#/properties/confirmPrimaryContact-input-0-row')).toBeNull();
  });

  describe('with a file field in review', () => {
    const renderFileReview = (
      file: JsonSchema7,
      value: unknown,
      fileList: Record<string, { urn: string; filename?: string }[]>,
    ) =>
      render(
        <JsonFormContext.Provider value={{ data: new Map([['file-list', () => fileList]]) }}>
          <NonEmptyCellComponent
            openDeleteDialog={() => {}}
            handleChange={() => {}}
            schema={{ type: 'object', properties: { name: { type: 'string' }, file } }}
            rowPath="dependents"
            enabled={true}
            isInReview={true}
            isValid={true}
            count={1}
            data={[{ name: 'Bob', file: value }] as unknown as ComponentProps<typeof NonEmptyCellComponent>['data']}
            errors={[]}
            uischema={{ type: 'Control', scope: '#/properties/dependents' }}
          />
        </JsonFormContext.Provider>,
      );

    it("shows the file's name, not its file reference", () => {
      const { getByTestId } = renderFileReview({ type: 'string', format: 'file-urn' }, 'urn:file-1', {
        'dependents.0.file': [{ urn: 'urn:file-1', filename: 'birth-certificate.pdf' }],
      });

      const value = getByTestId('#/properties/file-input-0-review');
      expect(value).toHaveTextContent('birth-certificate.pdf');
      expect(value).not.toHaveTextContent('urn:file-1');
    });

    it('says a file was uploaded when its name is not loaded', () => {
      const { getByTestId } = renderFileReview({ type: 'string', format: 'file-urn' }, 'urn:file-1', {});

      const value = getByTestId('#/properties/file-input-0-review');
      expect(value).toHaveTextContent('File uploaded');
      expect(value).not.toHaveTextContent('urn:file-1');
    });

    it('shows every file name in a multi-file field', () => {
      const { getByTestId } = renderFileReview(
        { type: 'array', items: { type: 'string', format: 'file-urn' } },
        ['urn:file-1', 'urn:file-2'],
        {
          'dependents.0.file': [
            { urn: 'urn:file-1', filename: 'report-card.pdf' },
            { urn: 'urn:file-2', filename: 'passport.pdf' },
          ],
        },
      );

      const value = getByTestId('#/properties/file-input-0-review');
      expect(value).toHaveTextContent('report-card.pdf, passport.pdf');
      expect(value).not.toHaveTextContent('urn:file');
    });

    it('shows the name of a file nested in an object', () => {
      const { getByTestId } = renderFileReview(
        { type: 'object', properties: { phone: { type: 'string' }, photoId: { type: 'string', format: 'file-urn' } } },
        { phone: '7801111111', photoId: 'urn:file-1' },
        { 'dependents.0.file.photoId': [{ urn: 'urn:file-1', filename: 'photo-id.png' }] },
      );

      const value = getByTestId('#/properties/file-input-0-review');
      expect(value).toHaveTextContent('photo-id.png');
      expect(value).toHaveTextContent('7801111111');
      expect(value).not.toHaveTextContent('urn:file-1');
    });
  });
});

describe('Object List change reporting', () => {
  it('reports the step and scope to a host with no stepper in the tree', () => {
    (useJsonForms as jest.Mock).mockReturnValue({
      core: { schema: rootSchema, errors: [] },
      cells: [],
      renderers: [],
    });

    const onReviewChange = jest.fn();
    render(
      <ReviewRenderProvider onReviewChange={onReviewChange}>
        <table>
          <tbody>
            <ObjectArrayControl
              {...baseMockProps}
              data={[{ date: '2026-01-01', message: 'Hi' }]}
              isStepperReview={true}
              isTableReview={true}
              uischema={{ ...mockUISchema, options: { stepId: 5 } }}
            />
          </tbody>
        </table>
      </ReviewRenderProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Change' }));

    expect(onReviewChange).toHaveBeenCalledWith(5, '#/properties/comments');
  });
});
