import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import thunk from 'redux-thunk';
import { canSeeTenantJobs } from '@store/agentJobs/actions';
import { AgentJobView, JobSummary } from '@store/agentJobs/model';
import { AiRequests } from './aiRequests';

jest.mock('@store/agentJobs/actions', () => ({
  loadJobs: (criteria: unknown) => ({ type: 'test/loadJobs', criteria }),
  loadMoreJobs: () => ({ type: 'test/loadMoreJobs' }),
  refreshJobs: () => ({ type: 'test/refreshJobs' }),
  updateJob: (jobId: string, operation: string) => ({ type: 'test/updateJob', jobId, operation }),
  canSeeTenantJobs: jest.fn(),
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
  estimateTokens: 180000,
  tokensUsed: 104000,
  progress: { message: 'Page 5 of 12 · ~14 min left', total: 12, saved: 5, updatedAt: '2026-11-23T15:20:00.000Z' },
  user: { id: 'user-subbu', name: 'Subbu Mettu' },
  createdAt: '2026-11-23T15:12:00.000Z',
  expiresAt: '2026-12-07T15:12:00.000Z',
};

const tonightBuild: AgentJobView = {
  ...runningBuild,
  id: 'job-child-care',
  title: 'Add a section for each dependant with show/hide rules',
  target: { type: 'form', id: 'child-care', name: 'Child Care Subsidy' },
  status: 'queued',
  timing: 'tonight',
  progress: undefined,
  estimateTokens: 45000,
  tokensUsed: 0,
};

const failedCertificate: AgentJobView = {
  ...runningBuild,
  id: 'job-certificate',
  agentId: 'pdfGenerationAgent',
  agentName: 'PDF template AI',
  title: 'Make the certificate template bilingual (English and French)',
  target: { type: 'pdf-template', id: 'certificate', name: 'certificate' },
  status: 'failed',
  progress: undefined,
  error: 'Someone changed the template while this was waiting.',
};

const summary: JobSummary = {
  enabled: true,
  counts: { queued: 2, running: 1, review: 2, done: 2, failed: 1, cancelled: 0 },
  latest: [],
  emailOnFinish: false,
  quietHours: { start: '19:00', end: '07:00', now: false },
};

function createStore(results: AgentJobView[] = [runningBuild, tonightBuild, failedCertificate], next?: string) {
  return mockStore({
    tenant: { name: 'autotest' },
    agentJobs: {
      summary,
      list: { criteria: { scope: 'mine' }, results, loaded: true, next },
      busy: { list: false, detail: false },
    },
  });
}

function renderPage(store = createStore()) {
  const rendered = render(
    <Provider store={store}>
      <MemoryRouter>
        <AiRequests />
      </MemoryRouter>
    </Provider>,
  );
  return { ...rendered, store };
}

function loadedCriteria(store: ReturnType<typeof createStore>) {
  return store
    .getActions()
    .filter(({ type }) => type === 'test/loadJobs')
    .map(({ criteria }) => criteria);
}

function clickGoaButton(container: HTMLElement, testId: string) {
  fireEvent(container.querySelector(`goa-button[testid="${testId}"]`) as Element, new CustomEvent('_click'));
}

beforeEach(() => {
  (canSeeTenantJobs as jest.Mock).mockReturnValue(() => Promise.resolve(false));
});

afterEach(() => {
  jest.useRealTimers();
});

describe('AiRequests', () => {
  it("loads the user's own requests", () => {
    // Act
    const { store } = renderPage();

    // Assert
    expect(loadedCriteria(store)).toEqual([{ scope: 'mine' }]);
  });

  it('says when quiet hours start', () => {
    // Act
    const { container } = renderPage();

    // Assert
    expect(container.querySelector('goa-callout[testid="ai-requests-quiet-hours"]')).toHaveTextContent(
      'Quiet hours start at 7:00 PM.',
    );
  });

  it.each([
    ['all', 'All 8'],
    ['review', 'Ready to review 2'],
    ['failed', "Didn't finish 1"],
  ])('counts the %s requests on their filter', (filter, expected) => {
    // Act
    renderPage();

    // Assert
    expect(screen.getByTestId(`ai-requests-filter-${filter}`)).toHaveTextContent(expected);
  });

  it("loads the requests that didn't finish, failed or cancelled", () => {
    // Arrange
    const { store } = renderPage();

    // Act
    fireEvent.click(screen.getByTestId('ai-requests-filter-failed'));

    // Assert
    expect(loadedCriteria(store)).toContainEqual({ status: ['failed', 'cancelled'], scope: 'mine' });
  });

  it("loads one agent's requests", () => {
    // Arrange
    const { container, store } = renderPage();

    // Act
    fireEvent(
      container.querySelector('goa-dropdown[name="ai-requests-agent"]') as Element,
      new CustomEvent('_change', { detail: { name: 'ai-requests-agent', value: 'pdfGenerationAgent' } }),
    );

    // Assert
    expect(loadedCriteria(store)).toContainEqual({ agentId: 'pdfGenerationAgent', scope: 'mine' });
  });

  it('offers tenant admins everyone in the tenant', async () => {
    // Arrange
    (canSeeTenantJobs as jest.Mock).mockReturnValue(() => Promise.resolve(true));

    // Act
    const { container } = renderPage();

    // Assert
    await waitFor(() =>
      expect(container.querySelector('goa-dropdown-item[value="tenant"]')).toHaveAttribute(
        'label',
        'Everyone in autotest',
      ),
    );
  });

  it("doesn't offer everyone in the tenant when agent-service refuses", async () => {
    // Act
    const { container } = renderPage();
    await act(() => Promise.resolve());

    // Assert
    expect(container.querySelector('goa-dropdown[name="ai-requests-scope"]')).toBeNull();
  });

  it('shows how far a running request got', () => {
    // Act
    renderPage();

    // Assert
    expect(screen.getByTestId(`ai-request-detail-${runningBuild.id}`)).toHaveTextContent('Page 5 of 12 · ~14 min left');
  });

  it('shows an estimate of the tokens a waiting request needs', () => {
    // Act
    renderPage();

    // Assert
    expect(screen.getByTestId(`ai-request-${tonightBuild.id}`)).toHaveTextContent('~45,000 est.');
  });

  it('runs a request waiting for tonight sooner', () => {
    // Arrange
    const { container, store } = renderPage();

    // Act
    clickGoaButton(container, `ai-request-run-soon-${tonightBuild.id}`);

    // Assert
    expect(store.getActions()).toContainEqual({
      type: 'test/updateJob',
      jobId: tonightBuild.id,
      operation: 'run-soon',
    });
  });

  it('cancels a running request', () => {
    // Arrange
    const { container, store } = renderPage();

    // Act
    clickGoaButton(container, `ai-request-cancel-${runningBuild.id}`);

    // Assert
    expect(store.getActions()).toContainEqual({ type: 'test/updateJob', jobId: runningBuild.id, operation: 'cancel' });
  });

  it("tries again a request that didn't finish", () => {
    // Arrange
    const { container, store } = renderPage();

    // Act
    clickGoaButton(container, `ai-request-retry-${failedCertificate.id}`);

    // Assert
    expect(store.getActions()).toContainEqual({
      type: 'test/updateJob',
      jobId: failedCertificate.id,
      operation: 'retry',
    });
  });

  it('loads more requests when there are more', () => {
    // Arrange
    const { container, store } = renderPage(createStore([failedCertificate], 'cursor-2'));

    // Act
    clickGoaButton(container, 'ai-requests-load-more');

    // Assert
    expect(store.getActions()).toContainEqual({ type: 'test/loadMoreJobs' });
  });

  it('refreshes every 10 seconds while a request waits or runs', () => {
    // Arrange
    jest.useFakeTimers();
    const { store } = renderPage();

    // Act
    act(() => {
      jest.advanceTimersByTime(10_000);
    });

    // Assert
    expect(store.getActions()).toContainEqual({ type: 'test/refreshJobs' });
  });

  it('stops refreshing once every request listed has finished', () => {
    // Arrange
    jest.useFakeTimers();
    const { store } = renderPage(createStore([failedCertificate]));

    // Act
    act(() => {
      jest.advanceTimersByTime(30_000);
    });

    // Assert
    expect(store.getActions()).not.toContainEqual({ type: 'test/refreshJobs' });
  });

  it('explains the page when there are no requests yet', () => {
    // Act
    renderPage(createStore([]));

    // Assert
    expect(screen.getByTestId('ai-requests-empty')).toHaveTextContent('No AI requests yet.');
  });
});
