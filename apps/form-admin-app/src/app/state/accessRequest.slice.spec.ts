import axios from 'axios';
import { configureStore } from '@reduxjs/toolkit';
import {
  accessRequestReducer,
  accessRequestsSelector,
  canReviewAccessRequestsSelector,
  findAccessRequests,
  initialAccessRequestState,
  reviewAccessRequest,
} from './accessRequest.slice';
import { AccessRequest } from './types';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

jest.mock('./user.slice', () => ({
  ...jest.requireActual('./user.slice'),
  getAccessToken: jest.fn(() => Promise.resolve('token')),
}));

const definitionId = 'medical-intake';
const createRequest = (id: string, status: AccessRequest['status'] = 'pending'): AccessRequest => ({
  id,
  formDefinitionId: definitionId,
  status,
  firstName: 'Casey',
  lastName: 'Applicant',
  email: 'casey@example.com',
  data: { profession: 'Registered nurse' },
  submittedAt: '2026-11-25T12:00:00Z',
  reviewedAt: null,
  reviewedBy: null,
  reviewComment: null,
});

const httpError = (status: number, errorMessage?: string) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { errorMessage } } });

const createStore = () =>
  configureStore({
    reducer: {
      accessRequest: accessRequestReducer,
      config: () => ({ directory: { 'urn:ads:platform:form-service': 'https://form-service' } }),
      user: () => ({ user: { roles: [] } }),
    },
  });

describe('accessRequest slice', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    axiosMock.isAxiosError.mockReturnValue(true);
  });

  describe('findAccessRequests', () => {
    it('lists the requests of the status, newest page first, and appends the next page', async () => {
      const store = createStore();
      axiosMock.get
        .mockResolvedValueOnce({ data: { results: [createRequest('a')], page: { next: 'MjA=' } } })
        .mockResolvedValueOnce({ data: { results: [createRequest('b')], page: { next: null } } });

      await store.dispatch(findAccessRequests({ definitionId, status: 'pending' }));
      await store.dispatch(findAccessRequests({ definitionId, status: 'pending', after: 'MjA=' }));

      expect(axiosMock.get).toHaveBeenCalledWith(
        'https://form-service/form/v1/definitions/medical-intake/access-requests',
        expect.objectContaining({ params: { top: 20, after: undefined, status: 'pending' } }),
      );
      expect(accessRequestsSelector(store.getState() as never).map(({ id }) => id)).toEqual(['a', 'b']);
      expect(store.getState().accessRequest.next).toBeNull();
    });

    it('lists every status when the filter is empty', async () => {
      axiosMock.get.mockResolvedValueOnce({ data: { results: [], page: {} } });

      await createStore().dispatch(findAccessRequests({ definitionId, status: '' }));

      expect(axiosMock.get.mock.calls[0][1].params.status).toBeUndefined();
    });

    it('records why the user is not allowed to see the requests, instead of failing', async () => {
      const store = createStore();
      axiosMock.get.mockRejectedValueOnce(httpError(403, "only members of the form's approver group can"));

      const action = await store.dispatch(findAccessRequests({ definitionId, status: 'pending' }));

      expect(action.type).toBe(findAccessRequests.fulfilled.type);
      expect(store.getState().accessRequest.forbidden).toContain('approver group');
    });
  });

  describe('reviewAccessRequest', () => {
    const preloaded = () => {
      const store = createStore();
      axiosMock.get.mockResolvedValueOnce({ data: { results: [createRequest('a')], page: {} } });
      return store.dispatch(findAccessRequests({ definitionId, status: 'pending' })).then(() => store);
    };

    it('sends the decision with a trimmed comment and drops the request from the pending list', async () => {
      const store = await preloaded();
      axiosMock.patch.mockResolvedValueOnce({ data: { ...createRequest('a', 'approved'), reviewComment: 'OK' } });

      const { payload } = await store.dispatch(
        reviewAccessRequest({ definitionId, requestId: 'a', status: 'approved', comment: '  OK  ' }),
      );

      expect(axiosMock.patch).toHaveBeenCalledWith(
        'https://form-service/form/v1/definitions/medical-intake/access-requests/a',
        { status: 'approved', comment: 'OK' },
        expect.any(Object),
      );
      expect(payload).toMatchObject({ request: { status: 'approved' } });
      expect(store.getState().accessRequest.requests['a'].status).toBe('approved');
      expect(store.getState().accessRequest.results).toEqual([]);
    });

    it('keeps the server message, and the request pending, when the review fails', async () => {
      const store = await preloaded();
      axiosMock.patch.mockRejectedValueOnce(httpError(403, "Keycloak didn't allow adding the applicant."));

      await store.dispatch(reviewAccessRequest({ definitionId, requestId: 'a', status: 'approved' }));

      expect(store.getState().accessRequest.reviewError).toBe("Keycloak didn't allow adding the applicant.");
      expect(store.getState().accessRequest.requests['a'].status).toBe('pending');
    });

    it('reloads the request and explains when someone else reviewed it first', async () => {
      const store = await preloaded();
      axiosMock.patch.mockRejectedValueOnce(httpError(409));
      axiosMock.get.mockResolvedValueOnce({ data: createRequest('a', 'denied') });

      await store.dispatch(reviewAccessRequest({ definitionId, requestId: 'a', status: 'approved' }));

      expect(store.getState().accessRequest.reviewError).toContain('at the same time');
      expect(store.getState().accessRequest.requests['a'].status).toBe('denied');
    });
  });

  it('lets only writers and form admins review', () => {
    const stateWith = (roles: string[]) =>
      ({ accessRequest: initialAccessRequestState, user: { user: { roles } } }) as never;

    expect(canReviewAccessRequestsSelector(stateWith(['urn:ads:platform:form-service:form-access-writer']))).toBe(true);
    expect(canReviewAccessRequestsSelector(stateWith(['urn:ads:platform:form-service:form-admin']))).toBe(true);
    expect(canReviewAccessRequestsSelector(stateWith(['urn:ads:platform:form-service:form-access-reader']))).toBe(
      false,
    );
  });
});
