import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import thunk from 'redux-thunk';
import { loadQueue, updateQueueSettings } from '@store/agentJobs/actions';
import { AgentJobView, QueueOverview } from '@store/agentJobs/model';
import { QueueTab } from './queue';

jest.mock('@store/agentJobs/actions', () => ({
  loadQueue: jest.fn(),
  updateQueueJob: (jobId: string, operation: string) => ({ type: 'test/updateQueueJob', jobId, operation }),
  updateQueueSettings: jest.fn(),
}));

const mockStore = configureStore([thunk]);

const runningBuild: AgentJobView = {
  id: 'job-income-support',
  agentId: 'formGenerationAgent',
  agentName: 'Form AI',
  threadId: 'thread-income-support',
  title: 'Build form from Income-Support-Application.docx',
  target: { type: 'form', id: 'income-support', name: 'Income Support Application' },
  status: 'running',
  timing: 'soon',
  estimateTokens: 260000,
  tokensUsed: 104000,
  user: { id: 'user-subbu', name: 'Subbu Mettu' },
  createdAt: '2026-11-23T15:12:00.000Z',
  expiresAt: '2026-12-07T15:12:00.000Z',
  tenantName: 'autotest',
};

const farmGrant: AgentJobView = {
  ...runningBuild,
  id: 'job-farm-grant',
  target: { type: 'form', id: 'farm-grant', name: 'Farm Grant' },
  status: 'queued',
  position: 1,
  estimateTokens: 180000,
};

const childCare: AgentJobView = {
  ...farmGrant,
  id: 'job-child-care',
  target: { type: 'form', id: 'child-care', name: 'Child Care Subsidy' },
  position: 2,
  timing: 'tonight',
  estimateTokens: 45000,
  tenantName: 'child-care',
};

const queue: QueueOverview = {
  settings: {
    paused: false,
    quietHours: { start: '19:00', end: '07:00' },
    autoQueueTokens: 25000,
    autoQueuePages: 4,
    autoQueueCharacters: 8000,
    backgroundShare: { day: 0.3, quiet: 0.9 },
    maxWaitingPerUser: 5,
    retentionDays: 14,
  },
  quietNow: false,
  share: 0.3,
  usage: { last5Minutes: 61300, per5Minutes: 100000 },
  line: [runningBuild, farmGrant, childCare],
};

function renderTab() {
  const store = mockStore({ agentJobs: { queue } });
  const setActiveIndex = jest.fn();
  const rendered = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={['/admin/services/agent/queue']}>
        <QueueTab tabIndex={3} setActiveIndex={setActiveIndex} />
      </MemoryRouter>
    </Provider>,
  );
  return { ...rendered, store, setActiveIndex };
}

function iconButton(container: HTMLElement, testId: string) {
  return container.querySelector(`goa-icon-button[testid="${testId}"]`) as Element;
}

beforeEach(() => {
  (loadQueue as jest.Mock).mockReset().mockReturnValue(() => Promise.resolve(queue));
  (updateQueueSettings as jest.Mock).mockReset().mockReturnValue(() => Promise.resolve(queue.settings));
});

afterEach(() => {
  jest.useRealTimers();
});

describe('QueueTab', () => {
  it("shows the key's use over the last 5 minutes against its limit", () => {
    // Act
    renderTab();

    // Assert
    expect(screen.getByTestId('agent-queue-usage')).toHaveTextContent('61,300 / 100,000');
  });

  it('sums up what waits in the queue', () => {
    // Act
    renderTab();

    // Assert
    expect(screen.getByTestId('agent-queue-waiting')).toHaveTextContent(
      '2 requestsabout 225,000 tokens · 1 waiting for tonight',
    );
  });

  it('shows how the key is shared right now', () => {
    // Act
    renderTab();

    // Assert
    expect(screen.getByTestId('agent-queue-share')).toHaveTextContent(
      'Live chats · always first (70%)Background · up to 30%',
    );
  });

  it('says how much background requests may use in quiet hours', () => {
    // Act
    renderTab();

    // Assert
    expect(screen.getByTestId('agent-queue-share')).toHaveTextContent(
      'Quiet hours 7:00 PM – 7:00 AM: background may use up to 90%',
    );
  });

  it('offers to stop a running request', () => {
    // Act
    const { container } = renderTab();

    // Assert
    expect(container.querySelector(`goa-button[testid="agent-queue-cancel-${runningBuild.id}"]`)).toHaveTextContent(
      'Stop',
    );
  });

  it("can't move the first waiting request up", () => {
    // Act
    const { container } = renderTab();

    // Assert
    expect(iconButton(container, `agent-queue-up-${farmGrant.id}`)).toHaveAttribute('disabled', 'true');
  });

  it('moves a waiting request up the line', () => {
    // Arrange
    const { container, store } = renderTab();

    // Act
    fireEvent(iconButton(container, `agent-queue-up-${childCare.id}`), new CustomEvent('_click'));

    // Assert
    expect(store.getActions()).toContainEqual({
      type: 'test/updateQueueJob',
      jobId: childCare.id,
      operation: 'move-up',
    });
  });

  it('pauses the background queue', () => {
    // Arrange
    const { container } = renderTab();

    // Act
    fireEvent(
      container.querySelector('goa-checkbox[testid="agent-queue-paused"]') as Element,
      new CustomEvent('_change', { detail: { checked: true } }),
    );

    // Assert
    expect(updateQueueSettings).toHaveBeenCalledWith({ paused: true });
  });

  it('refreshes the queue every 5 seconds', () => {
    // Arrange
    jest.useFakeTimers();
    renderTab();

    // Act
    act(() => {
      jest.advanceTimersByTime(10_000);
    });

    // Assert
    expect(loadQueue).toHaveBeenCalledTimes(2);
  });

  it('says when the queue could not be refreshed', async () => {
    // Arrange
    jest.useFakeTimers();
    (loadQueue as jest.Mock).mockReturnValue(() => Promise.reject(new Error('Network Error')));
    const { container } = renderTab();

    // Act
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });

    // Assert
    await waitFor(() => expect(container.querySelector('goa-callout[testid="agent-queue-error"]')).not.toBeNull());
  });

  it('marks itself the active tab', () => {
    // Act
    const { setActiveIndex } = renderTab();

    // Assert
    expect(setActiveIndex).toHaveBeenCalledWith(3);
  });
});
