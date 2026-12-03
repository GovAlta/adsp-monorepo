import { AdspId } from '@abgov/adsp-service-sdk';
import { FileResult, JobState, JobStatus } from './types';

export function mapJob(serviceId: AdspId, { id, status, result }: JobState<FileResult>) {
  return {
    urn: `${serviceId}:v1:/jobs/${id}`,
    id,
    status,
    result: result ? { urn: result.urn, id: result.id, filename: result.filename } : null,
  };
}

// The 202 Accepted answer for a job that was just created, so every service hands back the same shape:
// a Location to poll (apiPath is the service's API root, e.g. /value/v1) and a body with the job's urn.
export function toAcceptedJob(
  serviceId: AdspId,
  apiPath: string,
  resourcePath: string,
  { id, status }: { id: string; status: JobStatus }
) {
  const resource = `${resourcePath.replace(/\/$/, '')}/${id}`;
  return {
    location: `${apiPath.replace(/\/$/, '')}${resource}`,
    body: { urn: `${serviceId}:v1:${resource}`, id, status, result: null },
  };
}
