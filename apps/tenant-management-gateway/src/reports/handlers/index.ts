import { ValueServiceClient } from '../client';
import { ReportCatalog } from '../types';
import { agentSummarySource } from './agent/summary';
import { createAgentTopResourcesHandler } from './agent/topResources';
import { pdfSummarySource } from './pdf/summary';
import { createSummaryHandler } from './summary';

/**
 * serviceId × sectionId → handler. Missing entry is 404.
 * Adding Form: handlers/form/summary.ts plus catalog.form.summary below.
 */
export function createReportCatalog(client: ValueServiceClient): ReportCatalog {
  return {
    pdf: {
      summary: createSummaryHandler(client, pdfSummarySource),
    },
    agent: {
      summary: createSummaryHandler(client, agentSummarySource),
      topResources: createAgentTopResourcesHandler(client),
    },
  };
}
