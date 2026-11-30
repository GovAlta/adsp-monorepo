import { fireEvent, render } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import { AccessRequests } from './AccessRequests';
import { initialAccessRequestState } from '../state';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

jest.mock('../state', () => {
  const actual = jest.requireActual('../state');
  return {
    ...actual,
    findAccessRequests: jest.fn((payload) => ({ type: 'access-request/find', payload })),
  };
});

const mockStore = configureStore();
const definitionId = 'medical-intake';

const createState = (accessRequest = {}) => ({
  accessRequest: {
    ...initialAccessRequestState,
    requests: {
      'request-1': {
        id: 'request-1',
        formDefinitionId: definitionId,
        status: 'pending',
        firstName: 'Casey',
        lastName: 'Applicant',
        email: 'casey@example.com',
        data: {},
        submittedAt: '2026-11-25T12:00:00Z',
        reviewedAt: null,
        reviewedBy: null,
        reviewComment: null,
      },
    },
    results: ['request-1'],
    ...accessRequest,
  },
});

const renderRequests = (store = mockStore(createState())) => ({
  store,
  ...render(
    <Provider store={store}>
      <MemoryRouter>
        <AccessRequests definitionId={definitionId} />
      </MemoryRouter>
    </Provider>,
  ),
});

describe('AccessRequests', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
  });

  it('loads the pending requests of the definition by default', () => {
    const { store } = renderRequests();

    expect(store.getActions()).toContainEqual({
      type: 'access-request/find',
      payload: { definitionId, status: 'pending' },
    });
  });

  it('lists the applicant, email, submission date and status of each request', () => {
    const { getByText } = renderRequests();

    expect(getByText('Casey Applicant')).toBeTruthy();
    expect(getByText('casey@example.com')).toBeTruthy();
    expect(getByText('Nov 25, 2026')).toBeTruthy();
    expect(getByText('Pending')).toBeTruthy();
  });

  it('opens a request when its row is selected', () => {
    const { getByText } = renderRequests();

    fireEvent.click(getByText('Casey Applicant').closest('tr'));

    expect(mockNavigate).toHaveBeenCalledWith('request-1');
  });

  it('changes the status filter', () => {
    const { store, baseElement } = renderRequests();

    fireEvent(
      baseElement.querySelector("goa-dropdown[testId='access-request-status']"),
      new CustomEvent('_change', { detail: { name: 'access-request-status', value: 'denied' } }),
    );

    expect(store.getActions()).toContainEqual({ type: 'accessRequest/setStatusFilter', payload: 'denied' });
  });

  it('says when there are no requests with the status', () => {
    const { getByTestId } = renderRequests(mockStore(createState({ results: [], statusFilter: 'denied' })));

    expect(getByTestId('access-requests-empty').textContent).toBe('There are no rejected access requests.');
  });

  it("explains why the user can't see the requests instead of the table", () => {
    const { baseElement } = renderRequests(
      mockStore(createState({ results: [], forbidden: "Only members of the form's approver group can." })),
    );

    expect(baseElement.querySelector("goa-callout[testId='access-requests-forbidden']").textContent).toContain(
      'approver group',
    );
    expect(baseElement.querySelector("goa-table[testId='access-requests-table']")).toBeNull();
  });
});
