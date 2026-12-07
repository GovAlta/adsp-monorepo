import { act, renderHook } from '@testing-library/react';
import { useHashNavigation } from './useHashNavigation';

describe('useHashNavigation', () => {
  beforeEach(() => {
    window.location.hash = '';
  });

  test('defaults to the overview section when there is no hash', () => {
    const { result } = renderHook(() => useHashNavigation());

    expect(result.current[0]).toBe('overview');
  });

  test('reads the initial section from the URL hash', () => {
    window.location.hash = '#services';

    const { result } = renderHook(() => useHashNavigation());

    expect(result.current[0]).toBe('services');
  });

  test('updates the URL hash when navigating', () => {
    const { result } = renderHook(() => useHashNavigation());

    act(() => result.current[1]('tenants'));

    expect(window.location.hash).toBe('#tenants');
  });

  test('updates the active section when navigating', () => {
    const { result } = renderHook(() => useHashNavigation());

    act(() => result.current[1]('announcements'));

    expect(result.current[0]).toBe('announcements');
  });

  test('follows hash changes made outside the hook', () => {
    const { result } = renderHook(() => useHashNavigation());

    act(() => {
      window.location.hash = '#services';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(result.current[0]).toBe('services');
  });
});
