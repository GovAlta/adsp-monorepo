import axios from 'axios';
import { adspGet } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { readPages, readTenantPage } from './tenantPage';

jest.mock('axios');
jest.mock('../adsp/client', () => ({ ...jest.requireActual('../adsp/client'), adspGet: jest.fn() }));

const query = { occurredFrom: '2026-12-15T00:00:00.000Z', occurredTo: '2026-12-15T12:00:00.000Z' };
const storedEvent = {
  timestamp: '2026-12-15T10:00:00.000Z',
  correlationId: 'submission-1',
  context: { namespace: 'form-service', name: 'form-submitted', trace: '00-abc', formId: 'f-1' },
  value: { payload: { applicant: { email: 'pat@gov.ab.ca' } } },
};
const logged = (events: unknown[], next?: string) => ({ data: { 'event-service': { event: events }, page: { next } } });

beforeAll(async () => {
  jest
    .mocked(adspGet)
    .mockResolvedValueOnce([
      { service: 'value-service', url: 'https://value.example', urn: 'urn:ads:platform:value-service' },
    ]);
  await loadDirectory('https://directory.example');
});

describe('readTenantPage', () => {
  beforeEach(() => jest.mocked(axios.get).mockReset());

  it('asks value-service for the tenant with the range, filters, size and cursor', async () => {
    jest.mocked(axios.get).mockResolvedValue(logged([]));

    await readTenantPage(
      'service-token',
      { id: 'urn:t1', after: 'MjU=' },
      { ...query, namespace: 'form-service', correlationId: 'sub-1' },
      25,
    );

    const [url, config] = jest.mocked(axios.get).mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/value/v1/event-service/values/event');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      tenantId: 'urn:t1',
      timestampMin: query.occurredFrom,
      timestampMax: query.occurredTo,
      top: '25',
      context: '{"namespace":"form-service"}',
      correlationId: 'sub-1',
      after: 'MjU=',
    });
    expect(config?.headers?.Authorization).toBe('Bearer service-token');
  });

  it('sends no context filter when neither service nor event is set', async () => {
    jest.mocked(axios.get).mockResolvedValue(logged([]));

    await readTenantPage('t', { id: 'urn:t1' }, query, 25);

    expect(new URL(jest.mocked(axios.get).mock.calls[0][0]).searchParams.has('context')).toBe(false);
  });

  it('returns only the shown fields, an ID from the page and position, and the next cursor', async () => {
    jest.mocked(axios.get).mockResolvedValue(logged([storedEvent, { timestamp: storedEvent.timestamp }], 'NTA='));

    const page = await readTenantPage('t', { id: 'urn:t1', after: 'MjU=' }, query, 25);

    expect(page).toEqual({
      tenantId: 'urn:t1',
      status: 'ok',
      next: 'NTA=',
      events: [
        {
          id: 'MjU=:0',
          occurredAt: storedEvent.timestamp,
          namespace: 'form-service',
          name: 'form-submitted',
          correlationId: 'submission-1',
        },
        { id: 'MjU=:1', occurredAt: storedEvent.timestamp, namespace: '', name: '' },
      ],
    });
    expect(JSON.stringify(page)).not.toMatch(/pat@gov\.ab\.ca|00-abc|f-1/);
  });

  it('tries once more when value-service is briefly unavailable', async () => {
    jest
      .mocked(axios.get)
      .mockRejectedValueOnce({ response: { status: 503 } })
      .mockResolvedValueOnce(logged([storedEvent]));

    const page = await readTenantPage('t', { id: 'urn:t1' }, query, 25);

    expect(page.status).toBe('ok');
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('reports a refused or failed read as an error for that tenant', async () => {
    jest
      .mocked(axios.get)
      .mockRejectedValueOnce({ response: { status: 403 } })
      .mockRejectedValueOnce(new Error('timeout'));

    await expect(readTenantPage('t', { id: 'urn:t1' }, query, 25)).resolves.toEqual({
      tenantId: 'urn:t1',
      status: 'error',
    });
    await expect(readTenantPage('t', { id: 'urn:t1' }, query, 25)).resolves.toEqual({
      tenantId: 'urn:t1',
      status: 'error',
    });
  });
});

describe('readPages', () => {
  beforeEach(() => jest.mocked(axios.get).mockReset());
  const tenants = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `urn:t${i}` }));

  it('reads at most 4 tenants at once, keeping their order', async () => {
    let running = 0;
    let most = 0;
    jest.mocked(axios.get).mockImplementation(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return logged([]);
    });

    const pages = await readPages('t', tenants(10), query, 25, () => false);

    expect(most).toBe(4);
    expect(pages.map((page) => page.tenantId)).toEqual(tenants(10).map(({ id }) => id));
  });

  it('starts no more tenant reads once the caller has gone', async () => {
    jest.mocked(axios.get).mockResolvedValue(logged([]));

    const pages = await readPages('t', tenants(10), query, 25, () => true);

    expect(axios.get).not.toHaveBeenCalled();
    expect(pages.every((page) => page.status === 'error')).toBe(true);
  });
});
