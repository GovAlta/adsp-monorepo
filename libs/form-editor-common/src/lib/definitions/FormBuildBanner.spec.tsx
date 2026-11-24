import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describeRunningBuild, FormBuildBanner } from './FormBuildBanner';

const mockDispatch = jest.fn();
const mockNavigate = jest.fn();
const mockFindActiveRequest = jest.fn();
const mockCancelQueuedRequest = jest.fn();
let mockState: { agent: { targetJobs: Record<string, unknown> } };

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }));
jest.mock(
  '@components/useAgentRequestQueue',
  () => ({ agentRequestPath: (jobId: string) => `/admin/ai-requests/${encodeURIComponent(jobId)}` }),
  { virtual: true },
);
jest.mock(
  '@store/agent/actions',
  () => ({
    findActiveRequest: (targetId: string) => mockFindActiveRequest(targetId),
    cancelQueuedRequest: (jobId: string) => mockCancelQueuedRequest(jobId),
  }),
  { virtual: true },
);
jest.mock(
  '@store/agent/selectors',
  () => ({
    targetJobSelector: (state: typeof mockState, targetId: string) => state.agent.targetJobs[targetId],
  }),
  { virtual: true },
);
jest.mock('@store/index', () => ({}), { virtual: true });
jest.mock('@abgov/react-components', () => ({
  GoabCallout: ({ heading, testId, children }: { heading: string; testId: string; children: React.ReactNode }) => (
    <section data-testid={testId}>
      <h3>{heading}</h3>
      {children}
    </section>
  ),
  GoabButtonGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  GoabButton: ({ children, onClick, testId }: { children: React.ReactNode; onClick: () => void; testId: string }) => (
    <button type="button" data-testid={testId} onClick={onClick}>
      {children}
    </button>
  ),
}));

type Job = Parameters<typeof describeRunningBuild>[0];

const FORM_ID = 'benefits-application';
const POLL_INTERVAL_MS = 10_000;

const waitingBuild: Job = {
  id: 'job-form-build-1',
  agentId: 'formGenerationAgent',
  agentName: 'Form AI',
  threadId: 'thread-1',
  title: 'Build a benefits application form from the attached guide',
  target: { type: 'form', id: FORM_ID, name: 'Benefits application' },
  status: 'queued',
  timing: 'soon',
  position: 1,
  estimateTokens: 180000,
  tokensUsed: 0,
  user: { id: 'user-jordan', name: 'Jordan Lee' },
  createdAt: '2026-11-23T21:05:00.000Z',
  expiresAt: '2026-12-07T21:05:00.000Z',
};

const runningBuild: Job = {
  ...waitingBuild,
  status: 'running',
  position: undefined,
  startedAt: '2026-11-23T21:41:00.000Z',
  progress: { message: 'Page 5 of 12 — Dependants', total: 12, saved: 4, updatedAt: '2026-11-23T21:52:00.000Z' },
};

/** The active request agent-service answers the next poll with. */
function answerPollWith(job: Job | undefined) {
  mockFindActiveRequest.mockReturnValueOnce(() => Promise.resolve(job));
}

function answerPollsWith(job: Job | undefined) {
  mockFindActiveRequest.mockReturnValue(() => Promise.resolve(job));
}

async function renderBanner(props: { definitionId?: string; enabled: boolean } = { definitionId: FORM_ID, enabled: true }) {
  let view: ReturnType<typeof render>;
  await act(async () => {
    view = render(<FormBuildBanner {...props} />);
  });
  return view;
}

beforeEach(() => {
  mockState = { agent: { targetJobs: {} } };
  // Runs thunks like redux-thunk, so a thunk's result comes back from dispatch.
  mockDispatch.mockImplementation((action) => (typeof action === 'function' ? action() : action));
  mockCancelQueuedRequest.mockImplementation((jobId: string) => ({ type: 'cancel-queued-request', jobId }));
});

afterEach(() => {
  jest.resetAllMocks();
});

describe('describeRunningBuild', () => {
  it('says the AI is building the form before it knows how many pages there are', () => {
    // Act
    const heading = describeRunningBuild({ ...runningBuild, progress: { updatedAt: '2026-11-23T21:42:00.000Z' } });

    // Assert
    expect(heading).toBe('The AI is building this form');
  });

  it('says the AI is building the form without progress yet', () => {
    // Act
    const heading = describeRunningBuild({ ...runningBuild, progress: undefined });

    // Assert
    expect(heading).toBe('The AI is building this form');
  });

  test.each([
    [4, 12, 'page 5 of 12'],
    [0, 12, 'page 1 of 12'],
    [12, 12, 'page 12 of 12'],
  ])('says the page being built after %i of %i saved is %s', (saved, total, page) => {
    // Act
    const heading = describeRunningBuild({
      ...runningBuild,
      progress: { saved, total, updatedAt: '2026-11-23T21:52:00.000Z' },
    });

    // Assert
    expect(heading).toBe(`The AI is building this form (${page})`);
  });

  it('starts at the first page when the saved count is missing', () => {
    // Act
    const heading = describeRunningBuild({
      ...runningBuild,
      progress: { total: 12, updatedAt: '2026-11-23T21:42:00.000Z' },
    });

    // Assert
    expect(heading).toBe('The AI is building this form (page 1 of 12)');
  });
});

describe('FormBuildBanner', () => {
  describe('without an active build', () => {
    it('renders nothing when no build is waiting or running for the form', async () => {
      // Arrange
      answerPollsWith(undefined);

      // Act
      const { container } = await renderBanner();

      // Assert
      expect(container).toBeEmptyDOMElement();
    });

    it('asks agent-service for the build of the form', async () => {
      // Arrange
      answerPollsWith(undefined);

      // Act
      await renderBanner();

      // Assert
      expect(mockFindActiveRequest).toHaveBeenCalledWith(FORM_ID);
    });

    test.each([
      ['Form AI is off for the tenant', { definitionId: FORM_ID, enabled: false }],
      ['the form is not saved yet', { definitionId: undefined, enabled: true }],
    ])('renders nothing when %s', async (_case, props) => {
      // Arrange
      answerPollsWith(runningBuild);

      // Act
      const { container } = await renderBanner(props);

      // Assert
      expect(container).toBeEmptyDOMElement();
    });

    test.each([
      ['Form AI is off for the tenant', { definitionId: FORM_ID, enabled: false }],
      ['the form is not saved yet', { definitionId: undefined, enabled: true }],
    ])('does not ask agent-service when %s', async (_case, props) => {
      // Act
      await renderBanner(props);

      // Assert
      expect(mockFindActiveRequest).not.toHaveBeenCalled();
    });
  });

  describe('while a build waits in the queue', () => {
    beforeEach(() => {
      answerPollsWith(waitingBuild);
    });

    it('says a build of the form is waiting in the queue', async () => {
      // Act
      await renderBanner();

      // Assert
      expect(screen.getByRole('heading')).toHaveTextContent('An AI build of this form is waiting in the queue.');
    });

    it('does not warn that changes may be overwritten yet', async () => {
      // Act
      await renderBanner();

      // Assert
      expect(screen.queryByText(/may be overwritten/)).not.toBeInTheDocument();
    });

    it('offers to cancel the build', async () => {
      // Act
      await renderBanner();

      // Assert
      expect(screen.getByTestId('form-ai-build-cancel')).toHaveTextContent('Cancel');
    });

    it('cancels the waiting build when the user picks "Cancel"', async () => {
      // Arrange
      await renderBanner();

      // Act
      fireEvent.click(screen.getByTestId('form-ai-build-cancel'));

      // Assert
      expect(mockDispatch).toHaveBeenCalledWith({ type: 'cancel-queued-request', jobId: 'job-form-build-1' });
    });
  });

  describe('while a build runs', () => {
    beforeEach(() => {
      answerPollsWith(runningBuild);
    });

    it('says which page the AI is building', async () => {
      // Act
      await renderBanner();

      // Assert
      expect(screen.getByRole('heading')).toHaveTextContent('The AI is building this form (page 5 of 12)');
    });

    it('warns that changes made to the form now may be overwritten', async () => {
      // Act
      await renderBanner();

      // Assert
      expect(screen.getByTestId('form-ai-build-banner')).toHaveTextContent(
        'Changes you make to the form now may be overwritten. Wait for it to finish, or stop the build.',
      );
    });

    it('offers to stop the build', async () => {
      // Act
      await renderBanner();

      // Assert
      expect(screen.getByTestId('form-ai-build-cancel')).toHaveTextContent('Stop build');
    });

    it('cancels the running build when the user picks "Stop build"', async () => {
      // Arrange
      await renderBanner();

      // Act
      fireEvent.click(screen.getByTestId('form-ai-build-cancel'));

      // Assert
      expect(mockDispatch).toHaveBeenCalledWith({ type: 'cancel-queued-request', jobId: 'job-form-build-1' });
    });

    it('shows the progress of the build among the AI requests when the user picks "View progress"', async () => {
      // Arrange
      await renderBanner();

      // Act
      fireEvent.click(screen.getByTestId('form-ai-build-view'));

      // Assert
      expect(mockNavigate).toHaveBeenCalledWith('/admin/ai-requests/job-form-build-1');
    });
  });

  describe('polling agent-service', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    async function waitForNextPoll() {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
      });
    }

    it('does not ask again before the next poll is due', async () => {
      // Arrange
      answerPollsWith(undefined);
      await renderBanner();

      // Act
      await act(async () => {
        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1);
      });

      // Assert
      expect(mockFindActiveRequest).toHaveBeenCalledTimes(1);
    });

    it('asks again every 10 seconds', async () => {
      // Arrange
      answerPollsWith(undefined);
      await renderBanner();

      // Act
      await waitForNextPoll();

      // Assert
      expect(mockFindActiveRequest).toHaveBeenCalledTimes(2);
    });

    it('shows a build that started since the last poll', async () => {
      // Arrange
      answerPollWith(undefined);
      answerPollWith(runningBuild);
      await renderBanner();

      // Act
      await waitForNextPoll();

      // Assert
      expect(screen.getByTestId('form-ai-build-banner')).toBeInTheDocument();
    });

    it('hides the banner once the build has finished', async () => {
      // Arrange
      answerPollWith(runningBuild);
      answerPollWith(undefined);
      await renderBanner();

      // Act
      await waitForNextPoll();

      // Assert
      expect(screen.queryByTestId('form-ai-build-banner')).not.toBeInTheDocument();
    });

    it('keeps showing the build when a poll fails', async () => {
      // Arrange
      answerPollWith(runningBuild);
      mockFindActiveRequest.mockReturnValueOnce(() => Promise.reject(new Error('Network Error')));
      await renderBanner();

      // Act
      await waitForNextPoll();

      // Assert
      expect(screen.getByTestId('form-ai-build-banner')).toBeInTheDocument();
    });

    it('stops asking once the editor closes', async () => {
      // Arrange
      answerPollsWith(undefined);
      const { unmount } = await renderBanner();

      // Act
      unmount();
      await waitForNextPoll();

      // Assert
      expect(mockFindActiveRequest).toHaveBeenCalledTimes(1);
    });
  });

  describe('updates agent-service pushes', () => {
    /** A poll that stays unanswered, so only pushed updates change what is shown. */
    function leavePollUnanswered() {
      mockFindActiveRequest.mockReturnValue(() => new Promise(() => undefined));
    }

    it('shows a build agent-service reports before the poll answers', async () => {
      // Arrange
      leavePollUnanswered();
      mockState = { agent: { targetJobs: { [FORM_ID]: runningBuild } } };

      // Act
      await renderBanner();

      // Assert
      expect(screen.getByRole('heading')).toHaveTextContent('The AI is building this form (page 5 of 12)');
    });

    it('shows the latest progress agent-service reports', async () => {
      // Arrange
      answerPollsWith(runningBuild);
      const { rerender } = await renderBanner();
      mockState = {
        agent: {
          targetJobs: {
            [FORM_ID]: { ...runningBuild, progress: { ...runningBuild.progress, saved: 8 } },
          },
        },
      };

      // Act
      rerender(<FormBuildBanner definitionId={FORM_ID} enabled />);

      // Assert
      expect(screen.getByRole('heading')).toHaveTextContent('The AI is building this form (page 9 of 12)');
    });

    it('hides the banner when agent-service reports the build finished', async () => {
      // Arrange
      answerPollsWith(runningBuild);
      const { rerender } = await renderBanner();
      mockState = { agent: { targetJobs: { [FORM_ID]: { ...runningBuild, status: 'done' } } } };

      // Act
      rerender(<FormBuildBanner definitionId={FORM_ID} enabled />);

      // Assert
      expect(screen.queryByTestId('form-ai-build-banner')).not.toBeInTheDocument();
    });

    it('keeps showing the running build when another request for the form finishes', async () => {
      // Arrange
      answerPollsWith(runningBuild);
      const { rerender } = await renderBanner();
      mockState = {
        agent: { targetJobs: { [FORM_ID]: { ...runningBuild, id: 'job-form-build-0', status: 'done' } } },
      };

      // Act
      rerender(<FormBuildBanner definitionId={FORM_ID} enabled />);

      // Assert
      expect(screen.getByTestId('form-ai-build-banner')).toBeInTheDocument();
    });

    it('shows nothing for a finished build agent-service reports while nothing is shown', async () => {
      // Arrange
      leavePollUnanswered();
      mockState = { agent: { targetJobs: { [FORM_ID]: { ...runningBuild, status: 'failed' } } } };

      // Act
      const { container } = await renderBanner();

      // Assert
      expect(container).toBeEmptyDOMElement();
    });
  });
});
