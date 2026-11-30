import { createAsyncThunk, createSelector, createSlice } from '@reduxjs/toolkit';
import axios from 'axios';
import type { AppState } from './store';
import { AccessRequest, AccessRequestStatus, FORM_SERVICE_ID, PagedResults } from './types';
import { getAccessToken } from './user.slice';
import { hasRole } from './util';

export const ACCESS_REQUEST_FEATURE_KEY = 'accessRequest';

const PAGE_SIZE = 20;

export const ACCESS_REQUEST_READER_ROLES = [
  'urn:ads:platform:form-service:form-access-reader',
  'urn:ads:platform:form-service:form-access-writer',
  'urn:ads:platform:form-service:form-admin',
];
export const ACCESS_REQUEST_WRITER_ROLES = [
  'urn:ads:platform:form-service:form-access-writer',
  'urn:ads:platform:form-service:form-admin',
];

export const ACCESS_REQUEST_STATUS_LABELS: Record<AccessRequestStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Rejected',
};

// An empty status filter lists requests of every status.
export type AccessRequestStatusFilter = AccessRequestStatus | '';

export interface AccessRequestState {
  requests: Record<string, AccessRequest>;
  results: string[];
  next: string | null;
  statusFilter: AccessRequestStatusFilter;
  // Set when form service refuses to list the requests, for example to a user outside the approver group.
  forbidden: string | null;
  busy: {
    loading: boolean;
    reviewing: boolean;
  };
  reviewError: string | null;
}

export const initialAccessRequestState: AccessRequestState = {
  requests: {},
  results: [],
  next: null,
  statusFilter: 'pending',
  forbidden: null,
  busy: {
    loading: false,
    reviewing: false,
  },
  reviewError: null,
};

const accessRequestsUrl = (state: AppState, definitionId: string, path = '') =>
  new URL(
    `/form/v1/definitions/${encodeURIComponent(definitionId)}/access-requests${path}`,
    state.config.directory[FORM_SERVICE_ID],
  ).href;

const toErrorMessage = (err: unknown): string =>
  (axios.isAxiosError(err) && err.response?.data?.errorMessage) || (err as Error).message;

const toRejectedValue = (err: unknown) => ({
  status: axios.isAxiosError(err) ? err.response?.status : undefined,
  message: toErrorMessage(err),
});

export const findAccessRequests = createAsyncThunk(
  'access-request/find',
  async (
    { definitionId, status, after }: { definitionId: string; status: AccessRequestStatusFilter; after?: string },
    { getState, rejectWithValue },
  ) => {
    const state = getState() as AppState;
    try {
      const token = await getAccessToken();
      const { data } = await axios.get<PagedResults<AccessRequest>>(accessRequestsUrl(state, definitionId), {
        headers: { Authorization: `Bearer ${token}` },
        params: { top: PAGE_SIZE, after, status: status || undefined },
      });
      return { ...data, forbidden: null as string };
    } catch (err) {
      // Shown on the tab instead of the error banner: it explains why the user can't see the requests.
      if (axios.isAxiosError(err) && err.response?.status === 403) {
        return { results: [], page: { after, next: null }, forbidden: toErrorMessage(err) };
      }
      return rejectWithValue(toRejectedValue(err));
    }
  },
);

export const loadAccessRequest = createAsyncThunk(
  'access-request/load',
  async ({ definitionId, requestId }: { definitionId: string; requestId: string }, { getState, rejectWithValue }) => {
    const state = getState() as AppState;
    try {
      const token = await getAccessToken();
      const { data } = await axios.get<AccessRequest>(
        accessRequestsUrl(state, definitionId, `/${encodeURIComponent(requestId)}`),
        { headers: { Authorization: `Bearer ${token}` } },
      );
      return data;
    } catch (err) {
      return rejectWithValue(toRejectedValue(err));
    }
  },
);

// Errors are returned rather than rejected, so the review dialog can show them and stay open.
export const reviewAccessRequest = createAsyncThunk(
  'access-request/review',
  async (
    {
      definitionId,
      requestId,
      status,
      comment,
    }: { definitionId: string; requestId: string; status: Exclude<AccessRequestStatus, 'pending'>; comment?: string },
    { getState, dispatch },
  ): Promise<{ request?: AccessRequest; error?: string }> => {
    const state = getState() as AppState;
    try {
      const token = await getAccessToken();
      const { data } = await axios.patch<AccessRequest>(
        accessRequestsUrl(state, definitionId, `/${encodeURIComponent(requestId)}`),
        { status, comment: comment?.trim() || undefined },
        { headers: { Authorization: `Bearer ${token}` } },
      );
      return { request: data };
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        // Someone else reviewed it first, or is reviewing it; show the request as it is now.
        await dispatch(loadAccessRequest({ definitionId, requestId }));
        return { error: 'Someone else reviewed this request at the same time, so it was not changed.' };
      }
      return { error: toErrorMessage(err) };
    }
  },
  {
    condition: (_, { getState }) => !(getState() as AppState).accessRequest.busy.reviewing,
  },
);

const accessRequestSlice = createSlice({
  name: ACCESS_REQUEST_FEATURE_KEY,
  initialState: initialAccessRequestState,
  reducers: {
    setStatusFilter: (state, { payload }: { payload: AccessRequestStatusFilter }) => {
      state.statusFilter = payload;
    },
    clearReviewError: (state) => {
      state.reviewError = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(findAccessRequests.pending, (state, { meta }) => {
        state.busy.loading = true;
        if (!meta.arg.after) {
          state.results = [];
          state.next = null;
        }
      })
      .addCase(findAccessRequests.fulfilled, (state, { payload, meta }) => {
        state.busy.loading = false;
        state.forbidden = payload.forbidden;
        payload.results.forEach((request) => {
          state.requests[request.id] = request;
        });
        const ids = payload.results.map(({ id }) => id);
        state.results = meta.arg.after ? [...state.results, ...ids] : ids;
        state.next = payload.page?.next || null;
      })
      .addCase(findAccessRequests.rejected, (state) => {
        state.busy.loading = false;
      })
      .addCase(loadAccessRequest.pending, (state) => {
        state.busy.loading = true;
      })
      .addCase(loadAccessRequest.fulfilled, (state, { payload }) => {
        state.busy.loading = false;
        state.requests[payload.id] = payload;
      })
      .addCase(loadAccessRequest.rejected, (state) => {
        state.busy.loading = false;
      })
      .addCase(reviewAccessRequest.pending, (state) => {
        state.busy.reviewing = true;
        state.reviewError = null;
      })
      .addCase(reviewAccessRequest.fulfilled, (state, { payload }) => {
        state.busy.reviewing = false;
        if (payload.request) {
          state.requests[payload.request.id] = payload.request;
          // A reviewed request no longer matches a pending filter.
          if (state.statusFilter && state.statusFilter !== payload.request.status) {
            state.results = state.results.filter((id) => id !== payload.request.id);
          }
        } else {
          state.reviewError = payload.error;
        }
      })
      .addCase(reviewAccessRequest.rejected, (state, { error }) => {
        state.busy.reviewing = false;
        state.reviewError = error.message;
      });
  },
});

export const accessRequestReducer = accessRequestSlice.reducer;
export const accessRequestActions = accessRequestSlice.actions;

export const accessRequestsSelector = createSelector(
  (state: AppState) => state.accessRequest.results,
  (state: AppState) => state.accessRequest.requests,
  (results, requests) => results.map((id) => requests[id]).filter((request) => !!request),
);

export const accessRequestSelector = (state: AppState, requestId: string) =>
  state.accessRequest.requests[requestId] || null;

export const accessRequestStateSelector = (state: AppState) => state.accessRequest;

export const canReadAccessRequestsSelector = (state: AppState) => hasRole(ACCESS_REQUEST_READER_ROLES, state.user.user);

export const canReviewAccessRequestsSelector = (state: AppState) =>
  hasRole(ACCESS_REQUEST_WRITER_ROLES, state.user.user);
