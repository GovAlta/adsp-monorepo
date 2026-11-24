import { createSelector } from '@reduxjs/toolkit';
import type { RootState } from '../index';
import { isWaiting } from './transitions';

export const jobSummarySelector = (state: RootState) => state.agentJobs.summary;

export const jobListSelector = (state: RootState) => state.agentJobs.list;

export const jobDetailSelector = (state: RootState) => state.agentJobs.detail;

export const queueOverviewSelector = (state: RootState) => state.agentJobs.queue;

export const jobNoticesSelector = (state: RootState) => state.agentJobs.notices;

export const agentJobsBusySelector = (state: RootState) => state.agentJobs.busy;

/** Whether any listed request is still waiting or running, so the list needs refreshing. */
export const hasWaitingJobsSelector = createSelector(jobListSelector, ({ results }) =>
  results.some(({ status }) => isWaiting(status)),
);
