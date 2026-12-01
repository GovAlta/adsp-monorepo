import { adspId } from '@abgov/adsp-service-sdk';
import { toAcceptedJob } from './mapper';

describe('toAcceptedJob', () => {
  const serviceId = adspId`urn:ads:platform:value-service`;

  it('returns the location to poll and the queued job body', () => {
    const accepted = toAcceptedJob(serviceId, '/value/v1', '/service-metric-rollups/jobs', {
      id: 'job-1',
      status: 'queued',
    });

    expect(accepted).toEqual({
      location: '/value/v1/service-metric-rollups/jobs/job-1',
      body: {
        urn: 'urn:ads:platform:value-service:v1:/service-metric-rollups/jobs/job-1',
        id: 'job-1',
        status: 'queued',
        result: null,
      },
    });
  });

  it('ignores trailing slashes on the paths', () => {
    const { location, body } = toAcceptedJob(serviceId, '/value/v1/', '/service-metric-rollups/jobs/', {
      id: 'job-2',
      status: 'queued',
    });

    expect(location).toBe('/value/v1/service-metric-rollups/jobs/job-2');
    expect(body.urn).toBe('urn:ads:platform:value-service:v1:/service-metric-rollups/jobs/job-2');
  });
});
