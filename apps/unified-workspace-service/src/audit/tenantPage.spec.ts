import axios from 'axios';
import { adspGet } from '../adsp/client';
import { loadDirectory } from '../adsp/directory';
import { readAcrossTenants } from './tenantPage';

jest.mock('axios');
jest.mock('../adsp/client', () => ({ ...jest.requireActual('../adsp/client'), adspGet: jest.fn() }));

const query = { occurredFrom: '2026-12-15T00:00:00.000Z', occurredTo: '2026-12-15T12:00:00.000Z' };
const storedEvent = {
  id: 'e1',
  tenantId: 'urn:t2',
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
const returns = (results: object[], next?: string) =>
  jest.mocked(axios.post).mockResolvedValue({ data: { results, page: { next } } });

beforeAll(async () => {
  jest
    .mocked(adspGet)
    .mockResolvedValueOnce([
      { service: 'audit-service:v1', url: 'https://audit.example/audit/v1', urn: 'urn:ads:platform:audit-service:v1' },
    ]);
  await loadDirectory('https://directory.example');
});

describe('readAcrossTenants', () => {
  beforeEach(() => jest.mocked(axios.post).mockReset());

  it('asks audit-service once for all the tenants, with the time range, filters, size and cursor', async () => {
    returns([]);

    await readAcrossTenants(
      'service-token',
      ['urn:t1', 'urn:t2'],
      { ...query, namespace: 'form-service', action: 'form-submitted' },
      25,
      'cursor-1',
    );

    expect(axios.post).toHaveBeenCalledTimes(1);
    const [url, body, config] = jest.mocked(axios.post).mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/audit/v1/events/tenants');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      top: '25',
      occurredFrom: query.occurredFrom,
      occurredTo: query.occurredTo,
      namespace: 'form-service',
      action: 'form-submitted',
      after: 'cursor-1',
    });
    expect(body).toEqual({ tenantIds: ['urn:t1', 'urn:t2'] });
    expect(config?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer service-token' }));
    expect(config?.timeout).toBe(10_000);
  });

  // Node's built-in fetch (undici before 7.30.4) can crash the process when a server closes a paused response.
  it("doesn't use Node's built-in fetch", async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    returns([]);

    await readAcrossTenants('t', ['urn:t1'], query, 25);

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('returns only the approved fields, with each event’s tenant, and the next cursor', async () => {
    returns([storedEvent], 'cursor-2');

    const page = await readAcrossTenants('t', ['urn:t1', 'urn:t2'], query, 25);

    expect(page).toEqual({
      next: 'cursor-2',
      events: [
        {
          id: 'e1',
          tenantId: 'urn:t2',
          occurredAt: '2026-12-15T10:00:00.000Z',
          namespace: 'form-service',
          action: 'form-submitted',
          severity: 'info',
          actor: 'Pat Doe',
        },
      ],
    });
  });

  it('tries once more after a second when audit-service is briefly unavailable', async () => {
    jest.useFakeTimers();
    try {
      jest
        .mocked(axios.post)
        .mockRejectedValueOnce(Object.assign(new Error('HTTP 503'), { response: { status: 503 } }))
        .mockResolvedValueOnce({ data: { results: [] } });

      const reading = readAcrossTenants('t', ['urn:t1'], query, 25);
      await jest.advanceTimersByTimeAsync(1000);

      await expect(reading).resolves.toEqual({ events: [] });
      expect(axios.post).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('fails without trying again after other failures', async () => {
    jest.mocked(axios.post).mockRejectedValueOnce(Object.assign(new Error('HTTP 403'), { response: { status: 403 } }));

    await expect(readAcrossTenants('t', ['urn:t1'], query, 25)).rejects.toThrow('HTTP 403');
    expect(axios.post).toHaveBeenCalledTimes(1);
  });

  it('shows the actor by name, else email, else ID, as Tenant Management does', async () => {
    returns([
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
    ]);

    const { events } = await readAcrossTenants('t', ['urn:t1'], query, 25);

    expect(events.map(({ id, actor }) => [id, actor])).toEqual([
      ['s', 'form-service'],
      ['c', 'my-app'],
      ['j', 'urn:ads:platform:audit-service'],
      ['u', 'Pat Doe'],
    ]);
  });

  it('never shows the name typed into a failed sign-in', async () => {
    const failed = (id: string, action: string, actor: object) => ({ ...storedEvent, id, action, actor });
    returns([
      failed('unknown-user', 'user.login-failed', { id: 'unknown', type: 'user', name: 'typed.name' }),
      failed('known-user', 'user.login-failed', { id: 'user-7', type: 'user', name: 'typed.name' }),
      failed('client', 'service-account.login-failed', { id: 'unknown', type: 'service', name: 'typed-client' }),
      failed('impersonation', 'user.impersonated', { id: 'unknown', type: 'user', name: 'admin.tester' }),
    ]);

    const { events } = await readAcrossTenants('t', ['urn:t1'], query, 25);

    expect(events.map(({ id, actor }) => [id, actor])).toEqual([
      ['unknown-user', undefined],
      ['known-user', 'user-7'],
      ['client', undefined],
      ['impersonation', 'admin.tester'],
    ]);
  });
});
