import { act, fireEvent, render } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import { AccessRequestDetails } from './AccessRequestDetails';
import { initialAccessRequestState } from '../state';

jest.mock('../state', () => {
  const actual = jest.requireActual('../state');
  return {
    ...actual,
    loadAccessRequest: jest.fn((payload) => ({ type: 'access-request/load', payload })),
    reviewAccessRequest: jest.fn((payload) => ({
      type: 'access-request/review',
      payload,
      unwrap: () => Promise.resolve({ request: { id: payload.requestId, status: payload.status } }),
    })),
  };
});

jest.mock('./FormViewer', () => ({
  FormViewer: ({ data }: { data: Record<string, unknown> }) => <div data-testid="answers">{JSON.stringify(data)}</div>,
}));

const mockStore = configureStore();
const definitionId = 'medical-intake';
const requestId = '6f1c2a9e-3b4d-4c8e-9a2f-1d5e7b8c9a01';
const writer = 'urn:ads:platform:form-service:form-access-writer';

const request = {
  id: requestId,
  formDefinitionId: definitionId,
  status: 'pending',
  firstName: 'Casey',
  lastName: 'Applicant',
  email: 'casey@example.com',
  data: { profession: 'Registered nurse' },
  submittedAt: '2026-11-25T12:00:00Z',
  reviewedAt: null,
  reviewedBy: null,
  reviewComment: null,
};

const createState = ({ roles = [writer], overrides = {}, reviewError = null } = {}) => ({
  user: { user: { id: 'reviewer', name: 'Reviewer', roles } },
  form: {
    definitions: {
      [definitionId]: {
        id: definitionId,
        name: 'Medical intake',
        registration: { enabled: true, dataSchema: { type: 'object' }, uiSchema: { type: 'VerticalLayout' } },
      },
    },
    selectedDefinition: definitionId,
  },
  accessRequest: {
    ...initialAccessRequestState,
    requests: { [requestId]: { ...request, ...overrides } },
    reviewError,
  },
});

const renderDetails = (store = mockStore(createState())) => ({
  store,
  ...render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[`/definitions/${definitionId}/access-requests/${requestId}`]}>
        <Routes>
          <Route path="/definitions/:definitionId/access-requests/:requestId" element={<AccessRequestDetails />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  ),
});

const click = (element: Element) => fireEvent(element, new CustomEvent('_click'));

describe('AccessRequestDetails', () => {
  it('loads the request and shows the applicant and their answers', () => {
    const { store, getByTestId, getByText } = renderDetails();

    expect(store.getActions()).toContainEqual({ type: 'access-request/load', payload: { definitionId, requestId } });
    expect(getByTestId('access-request-applicant').textContent).toBe('Casey Applicant');
    expect(getByText('casey@example.com')).toBeTruthy();
    expect(getByTestId('answers').textContent).toContain('Registered nurse');
  });

  it('approves a pending request with the comment entered', async () => {
    const { store, baseElement } = renderDetails();

    click(baseElement.querySelector("goa-button[testId='access-request-approve']"));
    fireEvent(
      baseElement.querySelector("goa-textarea[testId='access-request-comment']"),
      new CustomEvent('_change', { detail: { name: 'review-comment', value: 'Licence checked.' } }),
    );
    await act(async () => click(baseElement.querySelector("goa-button[testId='access-request-review-confirm']")));

    expect(store.getActions()).toContainEqual(
      expect.objectContaining({
        type: 'access-request/review',
        payload: { definitionId, requestId, status: 'approved', comment: 'Licence checked.' },
      }),
    );
    expect(baseElement.querySelector("goa-modal[testId='access-request-review']")).toBeNull();
  });

  it('rejects a pending request', async () => {
    const { store, baseElement } = renderDetails();

    click(baseElement.querySelector("goa-button[testId='access-request-reject']"));
    expect(baseElement.querySelector("goa-modal[testId='access-request-review']").getAttribute('heading')).toBe(
      'Reject this access request?',
    );
    await act(async () => click(baseElement.querySelector("goa-button[testId='access-request-review-confirm']")));

    expect(store.getActions()).toContainEqual(
      expect.objectContaining({ payload: expect.objectContaining({ status: 'denied' }) }),
    );
  });

  it('shows why a review failed in the dialog', () => {
    const { baseElement } = renderDetails(
      mockStore(createState({ reviewError: "Keycloak didn't allow adding the applicant to the form's user group." })),
    );

    click(baseElement.querySelector("goa-button[testId='access-request-approve']"));

    expect(baseElement.querySelector("goa-callout[testId='access-request-review-error']").textContent).toContain(
      "Keycloak didn't allow",
    );
  });

  it('shows the review of a processed request without approve or reject', () => {
    const { baseElement, getByTestId, getByText } = renderDetails(
      mockStore(
        createState({
          overrides: {
            status: 'denied',
            reviewedAt: '2026-11-26T09:00:00Z',
            reviewedBy: { id: 'reviewer-2', name: 'Riley Reviewer' },
            reviewComment: 'Licence not found.',
          },
        }),
      ),
    );

    expect(getByTestId('access-request-status-value').textContent).toBe('Rejected');
    expect(getByText('Riley Reviewer')).toBeTruthy();
    expect(getByTestId('access-request-review-comment').textContent).toBe('Licence not found.');
    expect(baseElement.querySelector("goa-button[testId='access-request-approve']")).toBeNull();
  });

  it('does not offer approve or reject to a reader', () => {
    const { baseElement } = renderDetails(
      mockStore(createState({ roles: ['urn:ads:platform:form-service:form-access-reader'] })),
    );

    expect(baseElement.querySelector("goa-button[testId='access-request-approve']")).toBeNull();
    expect(baseElement.querySelector("goa-button[testId='access-request-reject']")).toBeNull();
  });
});
