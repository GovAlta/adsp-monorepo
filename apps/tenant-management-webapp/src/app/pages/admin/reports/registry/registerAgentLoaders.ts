import { createReportSectionLoader } from './reportApi';
import { agentReport } from './services/agentReport';
import { registerSectionLoader } from './serviceReportRegistry';

/** The gateway serves agent summary and top resources; the agent report has no other sections. */
export const registerAgentReportLoaders = (): void => {
  registerSectionLoader(agentReport.id, 'summary', createReportSectionLoader('summary'));
  registerSectionLoader(agentReport.id, 'topResources', createReportSectionLoader('topResources'));
};
