import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import { AgentJobView, JobSummary } from '@store/agentJobs/model';
import { SUCCESS_NOTIFICATION } from '@store/notifications/actions';
import { AiRequestsMenu } from './AiRequestsMenu';

jest.mock('@store/agentJobs/actions', () => ({
  loadJobSummary: () => ({ type: 'test/loadJobSummary' }),
  setEmailOnFinish: (emailOnFinish: boolean) => ({ type: 'test/setEmailOnFinish', emailOnFinish }),
  updateJob: (jobId: string, operation: string) => ({ type: 'test/updateJob', jobId, operation }),
  jobNoticesShown: (jobIds: string[]) => ({ type: 'test/jobNoticesShown', jobIds }),
}));

const mockStore = configureStore([]);

const builtForm: AgentJobView = {
  id: 'job-income-support',
  agentId: 'formGenerationAgent',
  agentName: 'Form AI',
  threadId: 'thread-income-support',
  title: 'Build form from Income-Support-Application.docx',
  target: { type: 'form', id: 'income-support', name: 'Income Support Application' },
  status: 'done',
  timing: 'soon',
  estimateTokens: 180000,
  tokensUsed: 240000,
  result: { summary: '12 pages, 84 questions. 1 thing to check.' },
  user: { id: 'user-subbu', name: 'Subbu Mettu' },
  createdAt: '2026-11-23T15:12:00.000Z',
  finishedAt: '2026-11-23T15:58:00.000Z',
  expiresAt: '2026-12-07T15:12:00.000Z',
};

const failedCertificate: AgentJobView = {
  ...builtForm,
  id: 'job-certificate',
  agentId: 'pdfGenerationAgent',
  agentName: 'PDF template AI',
  title: 'Make the certificate template bilingual',
  target: { type: 'pdf-template', id: 'certificate', name: 'certificate' },
  status: 'failed',
  error: 'The template was changed while this was waiting.',
};

const summary: JobSummary = {
  enabled: true,
  counts: { queued: 2, running: 1, review: 2, done: 2, failed: 1, cancelled: 0 },
  latest: [builtForm, failedCertificate],
  emailOnFinish: false,
  quietHours: { start: '19:00', end: '07:00', now: false },
};

function createStore({
  jobSummary = summary,
  notices = [] as AgentJobView[],
  featureFlags = { Agent: true } as Record<string, boolean>,
} = {}) {
  return mockStore({ config: { featureFlags }, agentJobs: { summary: jobSummary, notices } });
}

function renderMenu(store = createStore()) {
  const rendered = render(
    <Provider store={store}>
      <MemoryRouter>
        <AiRequestsMenu />
      </MemoryRouter>
    </Provider>,
  );
  return { ...rendered, store };
}

function openPanel(container: HTMLElement) {
  fireEvent(
    container.querySelector('goa-icon-button[testid="ai-requests-toggle"]') as Element,
    new CustomEvent('_click'),
  );
}

afterEach(() => {
  jest.useRealTimers();
});

describe('AiRequestsMenu', () => {
  it('shows how many requests are running and ready', () => {
    // Act
    renderMenu();

    // Assert
    expect(screen.getByTestId('ai-requests-counts')).toHaveTextContent('1 running · 2 ready');
  });

  it('links to the AI requests page', () => {
    // Act
    renderMenu();

    // Assert
    expect(screen.getByTestId('ai-requests-link')).toHaveAttribute('href', '/admin/ai-requests');
  });

  it('stays hidden when agent-service has the queue turned off', () => {
    // Act
    renderMenu(createStore({ jobSummary: { ...summary, enabled: false } }));

    // Assert
    expect(screen.queryByTestId('ai-requests-menu')).toBeNull();
  });

  it('shows where the Agent service pages are off, since editors outside them send requests', () => {
    // Act
    renderMenu(createStore({ featureFlags: { Agent: false } }));

    // Assert
    expect(screen.getByTestId('ai-requests-menu')).toBeInTheDocument();
  });

  it('lists the latest finished requests when opened', () => {
    // Arrange
    const { container } = renderMenu();

    // Act
    openPanel(container);

    // Assert
    expect(screen.getByTestId(`ai-requests-latest-${builtForm.id}`)).toHaveTextContent(
      'Your form is built: Income Support Application',
    );
  });

  it('links a built form to its editor', () => {
    // Arrange
    const { container } = renderMenu();

    // Act
    openPanel(container);

    // Assert
    expect(screen.getByRole('link', { name: 'Open form' })).toHaveAttribute(
      'href',
      '/admin/services/form/edit/income-support',
    );
  });

  it("tries again a request that didn't finish", () => {
    // Arrange
    const { container, store } = renderMenu();
    openPanel(container);

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    // Assert
    expect(store.getActions()).toContainEqual({
      type: 'test/updateJob',
      jobId: failedCertificate.id,
      operation: 'retry',
    });
  });

  it('saves the choice to be emailed when a request finishes', () => {
    // Arrange
    const { container, store } = renderMenu();
    openPanel(container);

    // Act
    fireEvent(
      container.querySelector('goa-checkbox[testid="ai-requests-email-on-finish"]') as Element,
      new CustomEvent('_change', { detail: { checked: true } }),
    );

    // Assert
    expect(store.getActions()).toContainEqual({ type: 'test/setEmailOnFinish', emailOnFinish: true });
  });

  it('announces a request that just finished', () => {
    // Act
    const { store } = renderMenu(createStore({ notices: [builtForm] }));

    // Assert
    expect(store.getActions()).toContainEqual(
      expect.objectContaining({
        type: SUCCESS_NOTIFICATION,
        payload: expect.objectContaining({ message: 'Your form is built — Income Support Application' }),
      }),
    );
  });

  it('marks the announced requests so they are announced once', () => {
    // Act
    const { store } = renderMenu(createStore({ notices: [builtForm] }));

    // Assert
    expect(store.getActions()).toContainEqual({ type: 'test/jobNoticesShown', jobIds: [builtForm.id] });
  });

  it('reads the summary again every 30 seconds', () => {
    // Arrange
    jest.useFakeTimers();
    const { store } = renderMenu();
    store.clearActions();

    // Act
    act(() => {
      jest.advanceTimersByTime(30_000);
    });

    // Assert
    expect(store.getActions()).toEqual([{ type: 'test/loadJobSummary' }]);
  });
});
