import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import thunk from 'redux-thunk';
import { LiveTemplateChangedError, updateJob } from '@store/agentJobs/actions';
import { AgentJobDetail, ThreadMessage } from '@store/agentJobs/model';
import { SUCCESS_NOTIFICATION } from '@store/notifications/actions';
import { RequestDetail } from './requestDetail';

jest.mock('@store/tenant/actions', () => ({ getAccessToken: jest.fn() }));

jest.mock('@store/agentJobs/actions', () => ({
  ...jest.requireActual('@store/agentJobs/actions'),
  loadJob: (jobId: string) => ({ type: 'test/loadJob', jobId }),
  refreshJob: (jobId: string) => ({ type: 'test/refreshJob', jobId }),
  updateJob: jest.fn(),
}));

jest.mock('@store/agent/actions', () => ({
  connectAgent: () => ({ type: 'test/connectAgent' }),
  disconnectAgent: () => ({ type: 'test/disconnectAgent' }),
  startThread: (agent: string, threadId: string) => ({ type: 'test/startThread', agent, threadId }),
  messageAgent: (threadId: string, context: unknown, content: unknown) => ({
    type: 'test/messageAgent',
    threadId,
    context,
    content,
  }),
}));

interface ChatProps {
  threadId: string;
  context: Record<string, unknown>;
  messages: { id: string; from: string; content: unknown }[];
  disabled?: boolean;
  onSend: (threadId: string, context: Record<string, unknown>, content: unknown) => void;
}

jest.mock('@core-services/app-common', () => ({
  AgentChat: ({ threadId, context, messages, disabled, onSend }: ChatProps) => (
    <div data-testid="agent-chat" data-disabled={String(!!disabled)}>
      {messages.map((message) => (
        <p key={message.id} data-from={message.from}>
          {typeof message.content === 'string' ? message.content : JSON.stringify(message.content)}
        </p>
      ))}
      <button
        type="button"
        onClick={() => onSend(threadId, context, [{ type: 'text', text: 'Make the logo smaller' }])}
      >
        Send
      </button>
    </div>
  ),
}));

const mockStore = configureStore([thunk]);

const invoiceRedesign: AgentJobDetail = {
  id: 'job-invoice',
  agentId: 'pdfGenerationAgent',
  agentName: 'PDF template AI',
  threadId: 'thread-invoice',
  title: 'Redesign the invoice header',
  target: { type: 'pdf-template', id: 'invoice', name: 'invoice' },
  status: 'review',
  timing: 'tonight',
  estimateTokens: 40000,
  tokensUsed: 38240,
  user: { id: 'user-subbu', name: 'Subbu Mettu' },
  createdAt: '2026-11-22T23:58:00.000Z',
  startedAt: '2026-11-23T08:58:00.000Z',
  finishedAt: '2026-11-23T09:05:00.000Z',
  expiresAt: '2026-12-07T09:05:00.000Z',
  draft: {
    base: { header: '<h2>Invoice</h2>' },
    current: { header: '<h2>Invoice {{invoiceNumber}}</h2>' },
    changedFields: ['header'],
  },
};

const builtForm: AgentJobDetail = {
  ...invoiceRedesign,
  id: 'job-income-support',
  agentId: 'formGenerationAgent',
  agentName: 'Form AI',
  threadId: 'thread-income-support',
  title: 'Build form from Income-Support-Application.docx',
  target: { type: 'form', id: 'income-support', name: 'Income Support Application' },
  status: 'done',
  draft: undefined,
  result: { summary: '12 pages, 84 questions. 1 thing to check.' },
};

const transcript: ThreadMessage[] = [
  {
    id: 'message-1',
    role: 'user',
    createdAt: invoiceRedesign.createdAt,
    text: 'Redesign the invoice header with our logo on the left.',
    files: [],
    toolCalls: [],
  },
  {
    id: 'message-2',
    role: 'agent',
    createdAt: invoiceRedesign.finishedAt as string,
    text: 'Done. I put the logo and invoice number in a two-column header.',
    files: [],
    toolCalls: [],
  },
];

interface StateOptions {
  error?: string;
  /** Messages of the request's thread in the agent store, such as follow-ups sent from the page. */
  agentMessages?: { id: string }[];
}

function stateOf(job: AgentJobDetail | undefined, { error, agentMessages = [] }: StateOptions = {}) {
  return {
    agent: {
      threadMessages: { [invoiceRedesign.threadId]: agentMessages.map(({ id }) => id) },
      messages: Object.fromEntries(agentMessages.map((message) => [message.id, message])),
    },
    agentJobs: {
      detail: { jobId: job?.id ?? invoiceRedesign.id, job, messages: transcript, error },
      busy: { list: false, detail: false },
    },
  };
}

function renderPage(initialState = stateOf(invoiceRedesign), jobId = initialState.agentJobs.detail.jobId) {
  let state = initialState;
  const store = mockStore(() => state);
  const rendered = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[`/admin/ai-requests/${jobId}`]}>
        <Routes>
          <Route path="/admin/ai-requests/:jobId" element={<RequestDetail />} />
          <Route path="/admin/services/pdf/edit/:id" element={<div data-testid="pdf-editor" />} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  const setState = (next: typeof state) => {
    state = next;
    act(() => {
      store.dispatch({ type: 'test/stateChanged' });
    });
  };
  return { ...rendered, store, setState };
}

function clickGoaButton(container: HTMLElement, testId: string) {
  fireEvent(container.querySelector(`goa-button[testid="${testId}"]`) as Element, new CustomEvent('_click'));
}

function resolveUpdates(job: AgentJobDetail = { ...invoiceRedesign, status: 'done' }) {
  (updateJob as jest.Mock).mockImplementation(
    (jobId: string, operation: string, force?: boolean) => async (dispatch: (action: object) => void) => {
      dispatch({ type: 'test/updateJob', jobId, operation, force });
      return job;
    },
  );
}

beforeEach(() => {
  resolveUpdates();
});

describe('RequestDetail', () => {
  it('opens the request, and the agent socket for follow-ups and updates', () => {
    // Act
    const { store } = renderPage();

    // Assert
    expect(store.getActions()).toEqual(
      expect.arrayContaining([{ type: 'test/loadJob', jobId: invoiceRedesign.id }, { type: 'test/connectAgent' }]),
    );
  });

  it('shows who did what, on what, when, and for how many tokens', () => {
    // Act
    renderPage();

    // Assert
    expect(screen.getByTestId('ai-request-meta')).toHaveTextContent(
      'PDF template AI · PDF template invoice · ran 8:58 AM – 9:05 AM · 38,240 AI tokens',
    );
  });

  it('shows the changes a request ready for review would make', () => {
    // Act
    renderPage();

    // Assert
    expect(screen.getByTestId('ai-request-changes-summary')).toHaveTextContent('1 part changed: header.');
  });

  it('previews the PDF draft next to its changes', () => {
    // Arrange
    renderPage();

    // Act
    fireEvent.click(screen.getByTestId('ai-request-preview-tab-btn'));

    // Assert
    expect(screen.getByTitle('Header preview')).toBeInTheDocument();
    expect(screen.getByTitle('PDF preview')).toBeInTheDocument();
  });

  it('says who applied the result', () => {
    // Act
    renderPage(
      stateOf({
        ...invoiceRedesign,
        status: 'done',
        result: { resolution: 'applied', resolvedBy: { id: 'admin-1', name: 'Pat Admin' } },
      }),
    );

    // Assert
    expect(screen.getByTestId('ai-request-resolution')).toHaveTextContent('Applied to the template by Pat Admin');
  });

  it("says the live template hasn't changed yet", () => {
    // Act
    const { container } = renderPage();

    // Assert
    expect(container.querySelector('goa-callout[testid="ai-request-not-applied"]')).toHaveTextContent(
      'Nothing has changed on your live template yet.',
    );
  });

  it('applies the changes to the template', async () => {
    // Arrange
    const { container, store } = renderPage();

    // Act
    clickGoaButton(container, 'ai-request-apply');

    // Assert
    await waitFor(() =>
      expect(store.getActions()).toContainEqual(
        expect.objectContaining({
          type: SUCCESS_NOTIFICATION,
          payload: expect.objectContaining({ message: 'Applied to the template.' }),
        }),
      ),
    );
  });

  it('asks before replacing a template that changed since the request was queued', async () => {
    // Arrange
    (updateJob as jest.Mock).mockReturnValueOnce(() =>
      Promise.reject(new LiveTemplateChangedError('The template changed since this request was queued.')),
    );
    const { container } = renderPage();

    // Act
    clickGoaButton(container, 'ai-request-apply');

    // Assert
    await waitFor(() =>
      expect(container.querySelector('goa-modal[testid="ai-request-replace-modal"]')).toHaveAttribute('open', 'true'),
    );
  });

  it('replaces the template once the user confirms', async () => {
    // Arrange
    (updateJob as jest.Mock).mockReturnValueOnce(() =>
      Promise.reject(new LiveTemplateChangedError('The template changed since this request was queued.')),
    );
    const { container, store } = renderPage();
    clickGoaButton(container, 'ai-request-apply');
    await waitFor(() =>
      expect(container.querySelector('goa-modal[testid="ai-request-replace-modal"]')).toHaveAttribute('open', 'true'),
    );

    // Act
    clickGoaButton(container, 'ai-request-replace-confirm');

    // Assert
    await waitFor(() =>
      expect(store.getActions()).toContainEqual({
        type: 'test/updateJob',
        jobId: invoiceRedesign.id,
        operation: 'apply',
        force: true,
      }),
    );
  });

  it('discards the changes', async () => {
    // Arrange
    const { container, store } = renderPage();

    // Act
    clickGoaButton(container, 'ai-request-discard');

    // Assert
    await waitFor(() =>
      expect(store.getActions()).toContainEqual({
        type: 'test/updateJob',
        jobId: invoiceRedesign.id,
        operation: 'discard',
        force: undefined,
      }),
    );
  });

  it('opens the template in its editor', () => {
    // Arrange
    const { container } = renderPage();

    // Act
    clickGoaButton(container, 'ai-request-open-editor');

    // Assert
    expect(screen.getByTestId('pdf-editor')).toBeInTheDocument();
  });

  it('links a built form to its editor', () => {
    // Act
    renderPage(stateOf(builtForm));

    // Assert
    expect(screen.getByTestId('ai-request-open-form')).toHaveAttribute(
      'href',
      '/admin/services/form/edit/income-support',
    );
  });

  it("says why a request didn't finish", () => {
    // Arrange
    const failed = { ...builtForm, status: 'failed' as const, error: 'The AI service was busy for too long.' };

    // Act
    const { container } = renderPage(stateOf(failed));

    // Assert
    expect(container.querySelector('goa-callout[testid="ai-request-error"]')).toHaveTextContent(
      'The AI service was busy for too long.',
    );
  });

  it("explains a request that can't be opened", () => {
    // Act
    const { container } = renderPage(stateOf(undefined, { error: "This request doesn't exist any more." }));

    // Assert
    expect(container.querySelector('goa-callout[testid="ai-request-load-error"]')).toHaveAttribute(
      'heading',
      "Couldn't open this request",
    );
  });

  it('shows the saved conversation', () => {
    // Act
    renderPage();

    // Assert
    expect(screen.getByTestId('agent-chat')).toHaveTextContent(
      'Done. I put the logo and invoice number in a two-column header.',
    );
  });

  it('takes follow-ups while the result waits for review', () => {
    // Act
    renderPage();

    // Assert
    expect(screen.getByTestId('ai-request-follow-up-hint')).toHaveTextContent(
      'Small follow-ups run right away. Big ones go back in the queue.',
    );
  });

  it('takes no follow-ups once the result was applied', () => {
    // Act
    renderPage(stateOf({ ...invoiceRedesign, status: 'done', result: { resolution: 'applied' } }));

    // Assert
    expect(screen.getByTestId('agent-chat')).toHaveAttribute('data-disabled', 'true');
  });

  it("sends a follow-up about the request's draft on its own thread", () => {
    // Arrange
    const { store } = renderPage();

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    // Assert
    expect(store.getActions()).toEqual(
      expect.arrayContaining([
        { type: 'test/startThread', agent: invoiceRedesign.agentId, threadId: invoiceRedesign.threadId },
        {
          type: 'test/messageAgent',
          threadId: invoiceRedesign.threadId,
          context: { jobId: invoiceRedesign.id },
          content: [{ type: 'text', text: 'Make the logo smaller' }],
        },
      ]),
    );
  });

  it('reads the draft again once the reply to a follow-up finishes', () => {
    // Arrange
    const { store, setState } = renderPage();
    const question = { id: 'follow-up-1', threadId: invoiceRedesign.threadId, from: 'user', content: [] };
    const reply = {
      id: 'reply-1',
      threadId: invoiceRedesign.threadId,
      from: 'agent',
      content: 'Updated: the logo is now 120px wide.',
      streaming: false,
      toolCalls: [],
    };

    // Act
    setState(stateOf(invoiceRedesign, { agentMessages: [question, reply] }));

    // Assert
    expect(store.getActions()).toContainEqual({ type: 'test/refreshJob', jobId: invoiceRedesign.id });
  });

  it('closes the agent socket when the page closes', () => {
    // Arrange
    const { store, unmount } = renderPage();

    // Act
    unmount();

    // Assert
    expect(store.getActions()).toContainEqual({ type: 'test/disconnectAgent' });
  });
});
