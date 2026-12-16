import axios from 'axios';
import { adspGet } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { logger } from '../logger';
import { readPages, readTenantPage } from './tenantPage';

jest.mock('axios');
jest.mock('../adsp/client', () => ({ ...jest.requireActual('../adsp/client'), adspGet: jest.fn() }));

const query = { occurredFrom: '2026-12-15T00:00:00.000Z', occurredTo: '2026-12-15T12:00:00.000Z' };
const storedEvent = {
  id: 'e1',
  eventId: 'ev-1',
  namespace: 'form-service',
  writtenBy: 'urn:ads:platform:form-service',
  occurredAt: '2026-12-15T10:00:00.000Z',
  action: 'form-submitted',
  status: 'success',
  severity: 'info',
  category: 'runtime',
  actor: { id: 'user-9', type: 'user', name: 'Pat Doe', email: 'pat@gov.ab.ca', roles: ['x'] },
  resource: { type: 'form', id: 'f-1', name: 'Pat Doe application' },
  changeSet: { before: { a: 1 }, after: { a: 2 } },
  metadata: { note: 'secret' },
  correlationId: 'c-1',
  sessionId: 's-1',
};

beforeAll(async () => {
  jest
    .mocked(adspGet)
    .mockResolvedValueOnce([
      { service: 'audit-service:v1', url: 'https://audit.example/audit/v1', urn: 'urn:ads:platform:audit-service:v1' },
    ]);
  await loadDirectory('https://directory.example');
});

describe('readPages', () => {
  beforeEach(() => jest.mocked(axios.get).mockReset());

  const slowly = () => {
    let running = 0;
    let most = 0;
    jest.mocked(axios.get).mockImplementation(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return { data: { results: [] } };
    });
    return () => most;
  };
  const tenants = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `urn:t${i}` }));

  it('reads at most 4 tenants at once, keeping their order', async () => {
    const most = slowly();

    const pages = await readPages('t', tenants(10), query, 25, () => false);

    expect(most()).toBe(4);
    expect(pages.map((page) => page.tenantId)).toEqual(tenants(10).map(({ id }) => id));
  });

  it('starts no more tenant reads once the caller has gone', async () => {
    slowly();
    let gone = false;
    jest.mocked(axios.get).mockImplementationOnce(async () => {
      gone = true;
      return { data: { results: [] } };
    });

    const pages = await readPages('t', tenants(10), query, 25, () => gone);

    expect(jest.mocked(axios.get).mock.calls.length).toBeLessThanOrEqual(4);
    expect(pages.filter((page) => page.status === 'error').length).toBeGreaterThanOrEqual(6);
  });
});

describe('readTenantPage', () => {
  beforeEach(() => jest.mocked(axios.get).mockReset());

  it('asks audit-service for the tenant with the time range, filters, size and cursor', async () => {
    jest.mocked(axios.get).mockResolvedValue({ data: { results: [] } });

    await readTenantPage(
      'service-token',
      { id: 'urn:t1', after: 'cursor-1' },
      { ...query, action: 'form-submitted', status: 'failure' },
      25,
    );

    const [url, config] = jest.mocked(axios.get).mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/audit/v1/events');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      tenantId: 'urn:t1',
      top: '25',
      occurredFrom: query.occurredFrom,
      occurredTo: query.occurredTo,
      action: 'form-submitted',
      status: 'failure',
      after: 'cursor-1',
    });
    expect(config?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer service-token' }));
    expect(config?.timeout).toBe(10_000);
  });

  // Node's built-in fetch (undici before 7.30.4) can crash the process when a server closes a paused response.
  it("doesn't use Node's built-in fetch", async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    jest.mocked(axios.get).mockResolvedValue({ data: { results: [] } });

    await readTenantPage('t', { id: 'urn:t1' }, query, 25);

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('reads one service through its own path', async () => {
    jest.mocked(axios.get).mockResolvedValue({ data: { results: [] } });

    await readTenantPage('t', { id: 'urn:t1' }, { ...query, namespace: 'form service' }, 25);

    expect(new URL(jest.mocked(axios.get).mock.calls[0][0]).pathname).toBe('/audit/v1/form%20service/events');
  });

  it('returns only the approved fields and the next cursor', async () => {
    jest.mocked(axios.get).mockResolvedValue({ data: { results: [storedEvent], page: { next: 'cursor-2' } } });

    const page = await readTenantPage('t', { id: 'urn:t1' }, query, 25);

    expect(page).toEqual({
      tenantId: 'urn:t1',
      status: 'ok',
      next: 'cursor-2',
      events: [
        {
          id: 'e1',
          occurredAt: '2026-12-15T10:00:00.000Z',
          namespace: 'form-service',
          action: 'form-submitted',
          severity: 'info',
          actor: 'Pat Doe',
        },
      ],
    });
  });

  it('logs a failed read with the tenant and status, and never the token', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    jest
      .mocked(axios.get)
      .mockRejectedValueOnce(
        Object.assign(new Error('Request failed with status code 429'), { response: { status: 429 } }),
      );

    await readTenantPage('secret-token', { id: 'urn:t1' }, query, 25);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('urn:t1'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('429'));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-token');
    warn.mockRestore();
  });

  it('tries a tenant once more after a second when audit-service is briefly unavailable', async () => {
    jest.useFakeTimers();
    try {
      jest
        .mocked(axios.get)
        .mockRejectedValueOnce(Object.assign(new Error('HTTP 503'), { response: { status: 503 } }))
        .mockResolvedValueOnce({ data: { results: [] } });

      const reading = readTenantPage('t', { id: 'urn:t1' }, query, 25);
      await jest.advanceTimersByTimeAsync(1000);

      await expect(reading).resolves.toEqual({ tenantId: 'urn:t1', status: 'ok', events: [] });
      expect(axios.get).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it("doesn't try again after other failures", async () => {
    jest.mocked(axios.get).mockRejectedValueOnce(Object.assign(new Error('HTTP 403'), { response: { status: 403 } }));

    await expect(readTenantPage('t', { id: 'urn:t1' }, query, 25)).resolves.toEqual({
      tenantId: 'urn:t1',
      status: 'error',
    });
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  it('shows the actor by name, else email, else ID, as Tenant Management does', async () => {
    jest.mocked(axios.get).mockResolvedValue({
      data: {
        results: [
          {
            ...storedEvent,
            id: 's',
            actor: {
              id: '3f1c2b4a-0d9e-4c8b-9a7f-6e5d4c3b2a1f',
              type: 'service',
              name: 'service-account-urn:ads:platform:form-service',
            },
          },
          { ...storedEvent, id: 'c', actor: { id: 'c1', type: 'service', name: 'service-account-my-app' } },
          { ...storedEvent, id: 'j', actor: { id: 'urn:ads:platform:audit-service', type: 'system' } },
          { ...storedEvent, id: 'u', actor: { id: 'user-9', type: 'user', name: 'Pat Doe' } },
        ],
      },
    });

    const page = await readTenantPage('t', { id: 'urn:t1' }, query, 25);

    const events = page.status === 'ok' ? page.events : [];
    expect(events.map(({ id, actor }) => [id, actor])).toEqual([
      ['s', 'form-service'],
      ['c', 'my-app'],
      ['j', 'urn:ads:platform:audit-service'],
      ['u', 'Pat Doe'],
    ]);
  });

  it('never shows the name typed into a failed sign-in', async () => {
    const failed = (id: string, action: string, actor: object) => ({ ...storedEvent, id, action, actor });
    jest.mocked(axios.get).mockResolvedValue({
      data: {
        results: [
          failed('unknown-user', 'user.login-failed', { id: 'unknown', type: 'user', name: 'typed.name' }),
          failed('known-user', 'user.login-failed', { id: 'user-7', type: 'user', name: 'typed.name' }),
          failed('client', 'service-account.login-failed', { id: 'unknown', type: 'service', name: 'typed-client' }),
          failed('impersonation', 'user.impersonated', { id: 'unknown', type: 'user', name: 'admin.tester' }),
        ],
      },
    });

    const page = await readTenantPage('t', { id: 'urn:t1' }, query, 25);

    const events = page.status === 'ok' ? page.events : [];
    expect(events.map(({ id, actor }) => [id, actor])).toEqual([
      ['unknown-user', undefined],
      ['known-user', 'user-7'],
      ['client', undefined],
      ['impersonation', 'admin.tester'],
    ]);
  });

  it('reports a refused or failed read as an error for that tenant', async () => {
    jest
      .mocked(axios.get)
      .mockRejectedValueOnce(
        Object.assign(new Error('Request failed with status code 403'), { response: { status: 403 } }),
      )
      .mockRejectedValueOnce(new Error('timeout of 10000ms exceeded'));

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
