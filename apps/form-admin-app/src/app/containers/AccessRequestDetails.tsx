import {
  GoabButton,
  GoabButtonGroup,
  GoabCallout,
  GoabFormItem,
  GoabModal,
  GoabTextArea,
} from '@abgov/react-components';
import { DateTime } from 'luxon';
import { FunctionComponent, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useParams } from 'react-router-dom';
import styled from 'styled-components';
import {
  ACCESS_REQUEST_STATUS_LABELS,
  AccessRequest,
  AppDispatch,
  AppState,
  accessRequestActions,
  accessRequestSelector,
  accessRequestStateSelector,
  canReviewAccessRequestsSelector,
  definitionSelector,
  loadAccessRequest,
  reviewAccessRequest,
} from '../state';
import { ActionsForm } from '../components/ActionsForm';
import { ContentContainer } from '../components/ContentContainer';
import { DetailsLayout } from '../components/DetailsLayout';
import { PropertiesContainer } from '../components/PropertiesContainer';
import { FormViewer } from './FormViewer';

const MAX_COMMENT_LENGTH = 1000;

const DetailsContainer = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
`;

const formatDate = (value: string) => DateTime.fromISO(value).toFormat('LLL d, yyyy');

type Decision = 'approved' | 'denied';

const DECISIONS: Record<
  Decision,
  { heading: string; action: string; busy: string; consequence: string; commentHelp: string }
> = {
  approved: {
    heading: 'Approve this access request?',
    action: 'Approve',
    busy: 'Approving...',
    consequence:
      "will be added to the form's user group and can use the form after they sign in again. They'll get an email " +
      'about the decision.',
    commentHelp: "Kept with the request for other reviewers. It isn't sent to the applicant.",
  },
  denied: {
    heading: 'Reject this access request?',
    action: 'Reject',
    busy: 'Rejecting...',
    consequence: "won't get access to the form. They'll get an email about the decision, and can submit a new request.",
    commentHelp:
      "The applicant sees this in the email and in the form app, so they know what to fix. Don't include private " +
      'information.',
  },
};

interface ReviewModalProps {
  request: AccessRequest;
  decision: Decision;
  reviewing: boolean;
  error: string | null;
  onReview: (comment: string) => void;
  onClose: () => void;
}

const ReviewModal: FunctionComponent<ReviewModalProps> = ({
  request,
  decision,
  reviewing,
  error,
  onReview,
  onClose,
}) => {
  const [comment, setComment] = useState('');
  const { heading, action, busy, consequence, commentHelp } = DECISIONS[decision];

  return (
    <GoabModal heading={heading} open={true} onClose={reviewing ? undefined : onClose} testId="access-request-review">
      <p>
        {request.firstName} {request.lastName} {consequence}
      </p>
      <GoabFormItem label="Comment" requirement="optional" helpText={commentHelp}>
        <GoabTextArea
          name="review-comment"
          testId="access-request-comment"
          value={comment}
          rows={3}
          width="100%"
          countBy="character"
          maxCount={MAX_COMMENT_LENGTH}
          disabled={reviewing}
          onChange={({ value }) => setComment(value)}
        />
      </GoabFormItem>
      {error && (
        <GoabCallout
          type="emergency"
          heading={`The request wasn't ${decision === 'approved' ? 'approved' : 'rejected'}`}
          mt="m"
          testId="access-request-review-error"
        >
          {error}
        </GoabCallout>
      )}
      <GoabButtonGroup alignment="end" mt="xl">
        <GoabButton size="compact" type="secondary" disabled={reviewing} onClick={onClose}>
          Cancel
        </GoabButton>
        <GoabButton
          size="compact"
          type="primary"
          variant={decision === 'denied' ? 'destructive' : undefined}
          testId="access-request-review-confirm"
          disabled={reviewing || comment.length > MAX_COMMENT_LENGTH}
          onClick={() => onReview(comment)}
        >
          {reviewing ? busy : action}
        </GoabButton>
      </GoabButtonGroup>
    </GoabModal>
  );
};

export const AccessRequestDetails: FunctionComponent = () => {
  const dispatch = useDispatch<AppDispatch>();
  const { definitionId, requestId } = useParams();
  const [decision, setDecision] = useState<Decision>(null);

  const definition = useSelector(definitionSelector);
  const request = useSelector((state: AppState) => accessRequestSelector(state, requestId));
  const { busy, reviewError } = useSelector(accessRequestStateSelector);
  const canReview = useSelector(canReviewAccessRequestsSelector);

  useEffect(() => {
    dispatch(loadAccessRequest({ definitionId, requestId }));
  }, [dispatch, definitionId, requestId]);

  const closeReview = () => {
    setDecision(null);
    dispatch(accessRequestActions.clearReviewError());
  };

  const review = async (comment: string) => {
    const { request: reviewed } = await dispatch(
      reviewAccessRequest({ definitionId, requestId, status: decision, comment }),
    ).unwrap();
    if (reviewed) {
      setDecision(null);
    }
  };

  const registration = definition?.registration;
  const pending = request?.status === 'pending';

  return (
    <DetailsLayout
      initialized={!!(definition && request)}
      header={
        request && (
          <PropertiesContainer>
            <GoabFormItem mr="xl" mb="s" label="Applicant">
              <span data-testid="access-request-applicant">
                {request.firstName} {request.lastName}
              </span>
            </GoabFormItem>
            <GoabFormItem mr="xl" mb="s" label="Email">
              {request.email}
            </GoabFormItem>
            <GoabFormItem mr="xl" mb="s" label="Submitted on">
              {formatDate(request.submittedAt)}
            </GoabFormItem>
            <GoabFormItem mr="xl" mb="s" label="Status">
              <span data-testid="access-request-status-value">{ACCESS_REQUEST_STATUS_LABELS[request.status]}</span>
            </GoabFormItem>
            {request.reviewedBy && (
              <GoabFormItem mr="xl" mb="s" label="Reviewed by">
                {request.reviewedBy.name}
              </GoabFormItem>
            )}
            {request.reviewedAt && (
              <GoabFormItem mr="xl" mb="s" label="Reviewed on">
                {formatDate(request.reviewedAt)}
              </GoabFormItem>
            )}
          </PropertiesContainer>
        )
      }
    >
      <DetailsContainer>
        <ContentContainer>
          {request?.reviewComment && (
            <GoabFormItem label="Review comment" mb="l">
              <span data-testid="access-request-review-comment">{request.reviewComment}</span>
            </GoabFormItem>
          )}
          <h3>Answers</h3>
          {registration?.dataSchema && registration?.uiSchema ? (
            <FormViewer
              dataSchema={registration.dataSchema}
              uiSchema={registration.uiSchema}
              data={request?.data}
              files={{}}
            />
          ) : (
            <p>The form doesn't ask applicants any questions.</p>
          )}
        </ContentContainer>
        {pending && canReview && (
          <ActionsForm>
            <GoabButtonGroup alignment="end">
              <GoabButton
                size="compact"
                type="secondary"
                testId="access-request-reject"
                disabled={busy.reviewing}
                onClick={() => setDecision('denied')}
              >
                Reject
              </GoabButton>
              <GoabButton
                size="compact"
                type="primary"
                testId="access-request-approve"
                disabled={busy.reviewing}
                onClick={() => setDecision('approved')}
              >
                Approve
              </GoabButton>
            </GoabButtonGroup>
          </ActionsForm>
        )}
      </DetailsContainer>
      {decision && request && (
        <ReviewModal
          request={request}
          decision={decision}
          reviewing={busy.reviewing}
          error={reviewError}
          onReview={review}
          onClose={closeReview}
        />
      )}
    </DetailsLayout>
  );
};
