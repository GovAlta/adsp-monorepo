import axios from 'axios';
import { adspGet } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { readPages, readTenantPage, readTenantSites } from './tenantPage';

jest.mock('axios');
jest.mock('../adsp/client', () => ({ ...jest.requireActual('../adsp/client'), adspGet: jest.fn() }));

const query = { occurredFrom: '2026-12-09T00:00:00.000Z', occurredTo: '2026-12-16T00:00:00.000Z' };
const storedEntry = {
  timestamp: '2026-12-15T10:00:00.000Z',
  correlationId: 'application-42',
  context: { site: 'https://a.example', view: '/apply', digest: 'sha-1', includesComment: true },
  value: { rating: 'good', ratingValue: 4, comment: 'Clear form', technicalIssue: '' },
};
const stored = (feedback: unknown[], next?: string) => ({ data: { feedback, page: { next } } });

beforeAll(async () => {
  jest.mocked(adspGet).mockResolvedValueOnce([
    {
      service: 'feedback-service:v1',
      url: 'https://feedback.example/feedback/v1',
      urn: 'urn:ads:platform:feedback-service:v1',
    },
    {
      service: 'configuration-service:v2',
      url: 'https://configuration.example/configuration/v2',
      urn: 'urn:ads:platform:configuration-service:v2',
    },
  ]);
  await loadDirectory('https://directory.example');
});

beforeEach(() => jest.mocked(axios.get).mockReset());

describe('readTenantPage', () => {
  it('asks feedback-service for the tenant with the range, site, size and cursor', async () => {
    jest.mocked(axios.get).mockResolvedValue(stored([]));

    await readTenantPage('service-token', { id: 'urn:t1', after: 'MjU=' }, { ...query, site: 'https://a.example' }, 25);

    const [url, config] = jest.mocked(axios.get).mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/feedback/v1/feedback');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      tenantId: 'urn:t1',
      start: query.occurredFrom,
      end: query.occurredTo,
      top: '25',
      site: 'https://a.example',
      after: 'MjU=',
    });
    expect(config?.headers?.Authorization).toBe('Bearer service-token');
  });

  it('returns only the shown fields, an ID from the page and position, and the next cursor', async () => {
    jest.mocked(axios.get).mockResolvedValue(stored([storedEntry], 'NTA='));

    const page = await readTenantPage('t', { id: 'urn:t1', after: 'MjU=' }, query, 25);

    expect(page).toEqual({
      tenantId: 'urn:t1',
      status: 'ok',
      next: 'NTA=',
      feedback: [
        {
          id: 'MjU=:0',
          occurredAt: '2026-12-15T10:00:00.000Z',
          site: 'https://a.example',
          view: '/apply',
          rating: 'good',
          ratingValue: 4,
          comment: 'Clear form',
          technicalIssue: '',
        },
      ],
    });
  });

  it('reports a refused or failed read as an error for that tenant', async () => {
    jest.mocked(axios.get).mockRejectedValue(Object.assign(new Error('refused'), { response: { status: 403 } }));

    await expect(readTenantPage('t', { id: 'urn:t1' }, query, 25)).resolves.toEqual({
      tenantId: 'urn:t1',
      status: 'error',
    });
  });
});

describe('readPages', () => {
  it('skips the tenants not yet read once the caller has gone', async () => {
    jest.mocked(axios.get).mockResolvedValue(stored([]));

    const pages = await readPages('t', [{ id: 'urn:t1' }, { id: 'urn:t2' }], query, 25, () => true);

    expect(pages).toEqual([
      { tenantId: 'urn:t1', status: 'error' },
      { tenantId: 'urn:t2', status: 'error' },
    ]);
    expect(axios.get).not.toHaveBeenCalled();
  });
});

describe('readTenantSites', () => {
  it("lists the sites in the tenant's feedback configuration, sorted", async () => {
    jest.mocked(axios.get).mockResolvedValue({
      data: {
        sites: [
          { url: 'https://b.example', views: [{ path: '/' }] },
          { url: 'https://a.example', allowAnonymous: true },
        ],
      },
    });

    await expect(readTenantSites('service-token', 'urn:t1')).resolves.toEqual([
      'https://a.example',
      'https://b.example',
    ]);
    expect(jest.mocked(axios.get).mock.calls[0][0]).toBe(
      `https://configuration.example/configuration/v2/configuration/platform/feedback-service/latest?tenantId=${encodeURIComponent('urn:t1')}`,
    );
  });

  it('lists none when the tenant has no feedback configuration', async () => {
    jest.mocked(axios.get).mockResolvedValue({ data: null });

    await expect(readTenantSites('t', 'urn:t1')).resolves.toEqual([]);
  });
});
