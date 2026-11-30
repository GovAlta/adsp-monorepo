import { GoabCallout, GoabDropdown, GoabDropdownItem, GoabFormItem } from '@abgov/react-components';
import { GoabDropdownOnChangeDetail } from '@abgov/ui-components-common';
import { RowLoadMore, RowSkeleton } from '@core-services/app-common';
import { DateTime } from 'luxon';
import { FunctionComponent, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import {
  ACCESS_REQUEST_STATUS_LABELS,
  AccessRequestStatusFilter,
  AppDispatch,
  accessRequestActions,
  accessRequestStateSelector,
  accessRequestsSelector,
  findAccessRequests,
} from '../state';
import { ContentContainer } from '../components/ContentContainer';
import { ResultsTable, SelectableRow } from '../components/ResultsTable';
import { SearchLayout } from '../components/SearchLayout';
import { SearchFormItemsContainer } from '../components/SearchFormItemsContainer';

const COLUMNS = 4;

const EMPTY_MESSAGES: Record<AccessRequestStatusFilter, string> = {
  pending: 'There are no pending access requests.',
  approved: 'There are no approved access requests.',
  denied: 'There are no rejected access requests.',
  '': 'There are no access requests for this form.',
};

const formatSubmitted = (value: string) => DateTime.fromISO(value).toFormat('LLL d, yyyy');

interface AccessRequestsProps {
  definitionId: string;
}

export const AccessRequests: FunctionComponent<AccessRequestsProps> = ({ definitionId }) => {
  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();

  const requests = useSelector(accessRequestsSelector);
  const { statusFilter, next, forbidden, busy } = useSelector(accessRequestStateSelector);

  useEffect(() => {
    dispatch(findAccessRequests({ definitionId, status: statusFilter }));
  }, [dispatch, definitionId, statusFilter]);

  const open = (requestId: string) => navigate(requestId);

  return (
    <SearchLayout
      searchForm={
        <form>
          <SearchFormItemsContainer>
            <GoabFormItem label="Status" mr="m">
              <GoabDropdown
                size="compact"
                name="access-request-status"
                testId="access-request-status"
                value={statusFilter}
                onChange={(detail: GoabDropdownOnChangeDetail) =>
                  dispatch(accessRequestActions.setStatusFilter(detail.value as AccessRequestStatusFilter))
                }
              >
                <GoabDropdownItem value="pending" label={ACCESS_REQUEST_STATUS_LABELS.pending} />
                <GoabDropdownItem value="approved" label={ACCESS_REQUEST_STATUS_LABELS.approved} />
                <GoabDropdownItem value="denied" label={ACCESS_REQUEST_STATUS_LABELS.denied} />
                <GoabDropdownItem value="" label="All statuses" />
              </GoabDropdown>
            </GoabFormItem>
          </SearchFormItemsContainer>
        </form>
      }
    >
      <ContentContainer>
        {forbidden ? (
          <GoabCallout
            type="important"
            heading="You can't view these access requests"
            testId="access-requests-forbidden"
          >
            {forbidden} Ask your administrator to add you to the form's approver group.
          </GoabCallout>
        ) : (
          <ResultsTable width="100%" testId="access-requests-table">
            <thead>
              <tr>
                <th>Applicant</th>
                <th>Email</th>
                <th>Submitted on</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {requests.map((request) => (
                <SelectableRow
                  key={request.id}
                  tabIndex={0}
                  aria-label={`Open the access request of ${request.firstName} ${request.lastName}`}
                  onClick={() => open(request.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      // Space would otherwise scroll the results.
                      event.preventDefault();
                      open(request.id);
                    }
                  }}
                >
                  <td>
                    {request.firstName} {request.lastName}
                  </td>
                  <td>{request.email}</td>
                  <td>{formatSubmitted(request.submittedAt)}</td>
                  <td>{ACCESS_REQUEST_STATUS_LABELS[request.status]}</td>
                </SelectableRow>
              ))}
              {!busy.loading && requests.length < 1 && (
                <tr>
                  <td colSpan={COLUMNS} data-testid="access-requests-empty">
                    {EMPTY_MESSAGES[statusFilter]}
                  </td>
                </tr>
              )}
              <RowSkeleton columns={COLUMNS} show={busy.loading} />
              <RowLoadMore
                columns={COLUMNS}
                next={next}
                loading={busy.loading}
                onLoadMore={(after) => dispatch(findAccessRequests({ definitionId, status: statusFilter, after }))}
              />
            </tbody>
          </ResultsTable>
        )}
      </ContentContainer>
    </SearchLayout>
  );
};
