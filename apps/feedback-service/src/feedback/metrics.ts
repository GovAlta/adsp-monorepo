import { AdspId, TENANT_METRIC_LABEL, toTenantMetricLabel } from '@abgov/adsp-service-sdk';
import type { Meter } from '@opentelemetry/api';
import type { Feedback } from './types';

export interface FeedbackMetrics {
  recordSubmission(tenantId: AdspId, feedback: Feedback): void;
}

/**
 * Creates the counter for feedback written to the value service. The view and the comment and technical issue text are
 * not labels, since they are unbounded and can contain personal information. Without a meter (metrics export not
 * configured) recording is a no-op.
 */
export function createFeedbackMetrics(meter: Meter | undefined): FeedbackMetrics {
  const submissions = meter?.createCounter('adsp.feedback.submissions', {
    description: 'Feedback submissions written to the value service.',
    unit: '{feedback}',
  });

  return {
    recordSubmission: (tenantId, { context, rating, technicalIssue }) => {
      submissions?.add(1, {
        [TENANT_METRIC_LABEL]: toTenantMetricLabel(tenantId),
        rating,
        site: context.site,
        technical_issue: String(!!technicalIssue),
      });
    },
  };
}

export const noopFeedbackMetrics = createFeedbackMetrics(undefined);
