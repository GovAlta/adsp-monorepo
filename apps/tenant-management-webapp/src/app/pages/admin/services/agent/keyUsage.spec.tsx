import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { useDispatch } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { KeyUsageSummary } from '@store/agent/model';
import { KeyUsage } from './keyUsage';

jest.mock('react-redux', () => ({
  useDispatch: jest.fn(),
}));

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: jest.fn(),
}));

jest.mock('@store/agent/actions', () => ({
  watchKeyUsage: jest.fn((onUsage, onError) => ({ type: 'watch', onUsage, onError })),
}));

const usage: KeyUsageSummary = {
  generatedAt: '2026-11-23T18:00:30.000Z',
  limits: { perMinute: 20000, per5Minutes: 100000 },
  lastMinute: { tokens: 18500, calls: 3 },
  last5Minutes: { tokens: 40000, calls: 9 },
  lastHour: { tokens: 90000, calls: 30 },
  last24Hours: { tokens: 250000, calls: 80 },
  perMinute: Array.from({ length: 60 }, (_, index) => ({
    minute: new Date(Date.parse('2026-11-23T17:01:00Z') + index * 60_000).toISOString(),
    tokens: index === 59 ? 18500 : 0,
  })),
  agents: [{ agent: 'formGenerationAgent', tokensLast5Minutes: 30000, tokensLastHour: 70000, callsLastHour: 20 }],
  tenants: [
    {
      tenantId: 'urn:autotest',
      tenantName: 'autotest',
      tokensLast5Minutes: 30000,
      tokensLastHour: 70000,
      callsLastHour: 20,
    },
  ],
  limitHits: {
    maasLastHour: 2,
    budgetLastHour: 1,
    errorsLastHour: 0,
    latest: {
      at: '2026-11-23T17:59:00.000Z',
      outcome: 'rate_limited',
      agent: 'formGenerationAgent',
      tenantName: 'autotest',
      reported: { used: 21000, limit: 20000, window: '1m' },
    },
  },
};

describe('KeyUsage', () => {
  const dispatch = jest.fn();
  const stopWatching = jest.fn();

  beforeEach(() => {
    dispatch.mockReset().mockImplementation((action) => (action?.type === 'watch' ? stopWatching : action));
    (useDispatch as jest.Mock).mockReturnValue(dispatch);
    (useNavigate as jest.Mock).mockReturnValue(jest.fn());
  });

  it("shows each window's tokens against the key's limits", () => {
    // Act
    render(<KeyUsage initial={usage} tabIndex={2} setActiveIndex={jest.fn()} />);

    // Assert
    expect(screen.getByTestId('key-usage-meter-last-minute')).toHaveTextContent('18,500 of 20,000 tokens (93%)');
    expect(screen.getByTestId('key-usage-meter-last-5-minutes')).toHaveTextContent('40,000 of 100,000 tokens (40%)');
    expect(screen.getByTestId('key-usage-meter-last-minute').querySelector('[data-level]')).toHaveAttribute(
      'data-level',
      'alert',
    );
  });

  it("shows when limits were hit, with the AI service's own count", () => {
    // Act
    render(<KeyUsage initial={usage} tabIndex={2} setActiveIndex={jest.fn()} />);

    // Assert
    expect(screen.getByTestId('key-usage-limit-hits')).toHaveTextContent('The AI service refused 2 calls');
    expect(screen.getByTestId('key-usage-latest-hit')).toHaveTextContent('counted 21,000 of 20,000 tokens per 1m');
  });

  it('shows the usage by agent and tenant', () => {
    // Act
    render(<KeyUsage initial={usage} tabIndex={2} setActiveIndex={jest.fn()} />);

    // Assert
    expect(screen.getByTestId('key-usage-agents')).toHaveTextContent('formGenerationAgent');
    expect(screen.getByTestId('key-usage-tenants')).toHaveTextContent('autotest');
  });

  it('stops watching live usage when the tab closes', () => {
    // Arrange
    const { unmount } = render(<KeyUsage initial={usage} tabIndex={2} setActiveIndex={jest.fn()} />);

    // Act
    unmount();

    // Assert
    expect(stopWatching).toHaveBeenCalled();
  });
});
