import { act, renderHook, waitFor } from '@testing-library/react';
import { useApi } from './useApi';

const response = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body });

describe('useApi', () => {
  test('loads the data from the url', async () => {
    global.fetch = jest.fn().mockResolvedValue(response({ items: [1, 2] }));

    const { result } = renderHook(() => useApi<{ items: number[] }>('/api/items'));

    await waitFor(() => expect(result.current.data).toEqual({ items: [1, 2] }));
  });

  test('is loading until the request settles', async () => {
    global.fetch = jest.fn().mockResolvedValue(response({}));

    const { result } = renderHook(() => useApi('/api/items'));

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  test('reports the error message from a failed response', async () => {
    global.fetch = jest.fn().mockResolvedValue(response({ error: 'Not allowed' }, false, 403));

    const { result } = renderHook(() => useApi('/api/items'));

    await waitFor(() => expect(result.current.error).toBe('Not allowed'));
  });

  test('falls back to the status when the failure has no message', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 404, json: async () => Promise.reject(new Error('x')) });

    const { result } = renderHook(() => useApi('/api/items'));

    await waitFor(() => expect(result.current.error).toBe('HTTP 404'));
  });

  test('says the service is unavailable on a 500 without a message', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 500, json: async () => Promise.reject(new Error('x')) });

    const { result } = renderHook(() => useApi('/api/items'));

    await waitFor(() => expect(result.current.error).toMatch(/temporarily unavailable/));
  });

  test('tells the user their session has expired on a 401, even when the body is not JSON', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 401, json: async () => Promise.reject(new SyntaxError('x')) });

    const { result } = renderHook(() => useApi('/api/items'));

    await waitFor(() => expect(result.current.error).toMatch(/Your session has expired/));
  });

  test('reports a network failure', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('network down'));

    const { result } = renderHook(() => useApi('/api/items'));

    await waitFor(() => expect(result.current.error).toBe('network down'));
  });

  test('does not request anything without a url', () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;

    const { result } = renderHook(() => useApi(null));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
  });

  test('requests again when reloaded', async () => {
    const fetchMock = jest.fn().mockResolvedValue(response({}));
    global.fetch = fetchMock;
    const { result } = renderHook(() => useApi('/api/items'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.reload());

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});
