import {
  Feedback,
  FeedbackMetrics,
  FeedbackSearchCriteria,
  FeedbackSite,
  FeedbackSummary,
  SelectedSite,
} from './models';

export const FETCH_FEEDBACKS_ACTION = 'feedback/FETCH_FEEDBACKS_ACTION';
export const EXPORT_FEEDBACKS_ACTION = 'feedback/EXPORT_FEEDBACKS_ACTION';
export const FETCH_FEEDBACKS_SUCCESS_ACTION = 'feedback/FETCH_FEEDBACKS_SUCCESS_ACTION';
export const FETCH_FEEDBACK_SUMMARY_ACTION = 'feedback/FETCH_FEEDBACK_SUMMARY_ACTION';
export const FETCH_FEEDBACK_SUMMARY_SUCCESS_ACTION = 'feedback/FETCH_FEEDBACK_SUMMARY_SUCCESS_ACTION';
export const CLEAR_FEEDBACK_SUMMARY_ACTION = 'feedback/CLEAR_FEEDBACK_SUMMARY_ACTION';
export const EXPORT_FEEDBACKS_SUCCESS_ACTION = 'feedback/EXPORT_FEEDBACKS_SUCCESS_ACTION';

export const FETCH_FEEDBACK_SITES_ACTION = 'feedback/FETCH_FEEDBACK_SITES_ACTION';
export const FETCH_FEEDBACK_SITES_SUCCESS_ACTION = 'feedback/FETCH_FEEDBACK_SITES_SUCCESS_ACTION';

export const UPDATE_FEEDBACK_SITE_ACTION = 'feedback/UPDATE_FEEDBACK_SITE_ACTION';
export const UPDATE_FEEDBACK_SITE_SUCCESS_ACTION = 'feedback/UPDATE_FEEDBACK_SITE_SUCCESS_ACTION';

export const DELETE_FEEDBACK_SITE_ACTION = 'feedback/DELETE_FEEDBACK_SITE_ACTION';
export const DELETE_FEEDBACK_SITE_SUCCESS_ACTION = 'feedback/DELETE_FEEDBACK_SITE_SUCCESS_ACTION';

export const FETCH_FEEDBACK_METRICS_ACTION = 'feedback/FETCH_FEEDBACK_METRICS_ACTION';
export const FETCH_FEEDBACK_METRICS_SUCCESS_ACTION = 'feedback/FETCH_FEEDBACK_METRICS_SUCCESS_ACTION';

export const FETCH_FEEDBACK_METRICS_MONTHLY_CHANGE_ACTION = 'feedback/FETCH_FEEDBACK_METRICS_MONTHLY_CHANGE_ACTION';
export const FETCH_FEEDBACK_METRICS_MONTHLY_CHANGE_SUCCESS_ACTION =
  'feedback/FETCH_FEEDBACK_METRICS_MONTHLY_CHANGE_SUCCESS_ACTION';

export interface FetchFeedbacksAction {
  type: typeof FETCH_FEEDBACKS_ACTION;
  feedback: FeedbackSite;
  searchCriteria: FeedbackSearchCriteria;
  // One based.
  page: number;
  pageSize: number;
  includeTotal: boolean;
}
export interface ExportFeedbacksAction {
  type: typeof EXPORT_FEEDBACKS_ACTION;
  site: SelectedSite;
  searchCriteria: FeedbackSearchCriteria;
}
export interface FetchFeedbackSummaryAction {
  type: typeof FETCH_FEEDBACK_SUMMARY_ACTION;
  site: string;
  searchCriteria: FeedbackSearchCriteria;
}
export interface FetchFeedbackSummarySuccessAction {
  type: typeof FETCH_FEEDBACK_SUMMARY_SUCCESS_ACTION;
  summary: FeedbackSummary;
}
export interface ClearFeedbackSummaryAction {
  type: typeof CLEAR_FEEDBACK_SUMMARY_ACTION;
}
export interface FetchFeedbacksSuccessAction {
  type: typeof FETCH_FEEDBACKS_SUCCESS_ACTION;
  payload: Feedback[];
  page: number;
  pageSize: number;
  // Only set when the total was requested; paging within the same criteria keeps the previous total.
  total?: number;
}
export interface ExportFeedbacksSuccessAction {
  type: typeof EXPORT_FEEDBACKS_SUCCESS_ACTION;
  exportData?: Feedback[];
}
export interface FetchFeedbackSitesAction {
  type: typeof FETCH_FEEDBACK_SITES_ACTION;
}
export interface FetchFeedbackSitesSuccessAction {
  type: typeof FETCH_FEEDBACK_SITES_SUCCESS_ACTION;
  results: FeedbackSite[];
}

export interface UpdateFeedbackSiteAction {
  type: typeof UPDATE_FEEDBACK_SITE_ACTION;
  site: FeedbackSite;
}

export interface UpdateFeedbackSiteSuccessAction {
  type: typeof UPDATE_FEEDBACK_SITE_SUCCESS_ACTION;
  sites: FeedbackSite[];
}

export interface DeleteFeedbackSiteAction {
  type: typeof DELETE_FEEDBACK_SITE_ACTION;
  site: FeedbackSite;
}

export interface DeleteFeedbackSiteSuccessAction {
  type: typeof DELETE_FEEDBACK_SITE_SUCCESS_ACTION;
  siteUrl: string;
}

export interface FetchFeedbackMetricsAction {
  type: typeof FETCH_FEEDBACK_METRICS_ACTION;
}

export interface FetchFeedbackMetricsSuccessAction {
  type: typeof FETCH_FEEDBACK_METRICS_SUCCESS_ACTION;
  metrics: FeedbackMetrics;
}
export interface FetchFeedbackMetricsMonthlyChangeAction {
  type: typeof FETCH_FEEDBACK_METRICS_MONTHLY_CHANGE_ACTION;
}

export interface FetchFeedbackMetricsMonthlyChangeSuccessAction {
  type: typeof FETCH_FEEDBACK_METRICS_MONTHLY_CHANGE_SUCCESS_ACTION;
  metrics: FeedbackMetrics;
}
export type FeedbackActionTypes =
  | FetchFeedbacksAction
  | FetchFeedbacksSuccessAction
  | ExportFeedbacksAction
  | ExportFeedbacksSuccessAction
  | FetchFeedbackSummaryAction
  | FetchFeedbackSummarySuccessAction
  | ClearFeedbackSummaryAction
  | FetchFeedbackSitesAction
  | FetchFeedbackSitesSuccessAction
  | UpdateFeedbackSiteAction
  | UpdateFeedbackSiteSuccessAction
  | DeleteFeedbackSiteAction
  | DeleteFeedbackSiteSuccessAction
  | FetchFeedbackMetricsAction
  | FetchFeedbackMetricsSuccessAction
  | FetchFeedbackMetricsMonthlyChangeAction
  | FetchFeedbackMetricsMonthlyChangeSuccessAction;

export const getFeedbacks = (
  payload: FeedbackSite,
  searchCriteria: FeedbackSearchCriteria,
  page: number,
  pageSize: number,
  includeTotal = false,
): FetchFeedbacksAction => ({
  type: FETCH_FEEDBACKS_ACTION,
  feedback: payload,
  searchCriteria,
  page,
  pageSize,
  includeTotal,
});
export const exportFeedbacks = (
  payload: SelectedSite,
  searchCriteria: FeedbackSearchCriteria,
): ExportFeedbacksAction => ({
  type: EXPORT_FEEDBACKS_ACTION,
  site: payload,
  searchCriteria,
});

export const getFeedbacksSuccess = (
  results: Feedback[],
  page: number,
  pageSize: number,
  total?: number,
): FetchFeedbacksSuccessAction => ({
  type: FETCH_FEEDBACKS_SUCCESS_ACTION,
  payload: results,
  page,
  pageSize,
  total,
});
export const exportFeedbacksSuccess = (exportData?: Feedback[]): ExportFeedbacksSuccessAction => ({
  type: EXPORT_FEEDBACKS_SUCCESS_ACTION,
  exportData,
});
export const getFeedbackSummary = (
  site: string,
  searchCriteria: FeedbackSearchCriteria,
): FetchFeedbackSummaryAction => ({
  type: FETCH_FEEDBACK_SUMMARY_ACTION,
  site,
  searchCriteria,
});
export const getFeedbackSummarySuccess = (summary: FeedbackSummary): FetchFeedbackSummarySuccessAction => ({
  type: FETCH_FEEDBACK_SUMMARY_SUCCESS_ACTION,
  summary,
});
export const clearFeedbackSummary = (): ClearFeedbackSummaryAction => ({
  type: CLEAR_FEEDBACK_SUMMARY_ACTION,
});
export const getFeedbackSites = (): FetchFeedbackSitesAction => ({
  type: FETCH_FEEDBACK_SITES_ACTION,
});
export const getFeedbackSitesSuccess = (results: FeedbackSite[]): FetchFeedbackSitesSuccessAction => ({
  type: FETCH_FEEDBACK_SITES_SUCCESS_ACTION,
  results,
});

export const updateFeedbackSite = (site: FeedbackSite): UpdateFeedbackSiteAction => ({
  type: UPDATE_FEEDBACK_SITE_ACTION,
  site,
});

export const updateFeedbackSiteSuccess = (sites: FeedbackSite[]): UpdateFeedbackSiteSuccessAction => ({
  type: UPDATE_FEEDBACK_SITE_SUCCESS_ACTION,
  sites,
});

export const deleteFeedbackSite = (site: FeedbackSite): DeleteFeedbackSiteAction => ({
  type: DELETE_FEEDBACK_SITE_ACTION,
  site,
});

export const deleteFeedbackSiteSuccess = (siteUrl: string): DeleteFeedbackSiteSuccessAction => ({
  type: DELETE_FEEDBACK_SITE_SUCCESS_ACTION,
  siteUrl,
});

export const fetchFeedbackMetrics = (): FetchFeedbackMetricsAction => ({
  type: FETCH_FEEDBACK_METRICS_ACTION,
});

export const fetchFeedbackMetricsSuccess = (metrics: FeedbackMetrics): FetchFeedbackMetricsSuccessAction => ({
  type: FETCH_FEEDBACK_METRICS_SUCCESS_ACTION,
  metrics,
});
export const fetchFeedbackMetricsMonthlyChange = (): FetchFeedbackMetricsMonthlyChangeAction => ({
  type: FETCH_FEEDBACK_METRICS_MONTHLY_CHANGE_ACTION,
});

export const fetchFeedbackMetricsMonthlyChangeSuccess = (
  metrics: FeedbackMetrics,
): FetchFeedbackMetricsMonthlyChangeSuccessAction => ({
  type: FETCH_FEEDBACK_METRICS_MONTHLY_CHANGE_SUCCESS_ACTION,
  metrics,
});
