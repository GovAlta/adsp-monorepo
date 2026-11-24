import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { AgentChat, AgentChatHistory } from './AgentChat';
import { AgentMessage, ChatSummary, QueuedReply, RequestSize, ToolCall, UserMessage } from '../types/agent';

jest.mock('react-markdown', () => ({
  __esModule: true,
  default: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
}));

jest.mock('remark-gfm', () => ({
  __esModule: true,
  default: () => undefined,
}));

jest.mock('@abgov/react-components', () => ({
  GoabDetails: ({ heading, children }: { heading: string; children: React.ReactNode }) => (
    <details>
      <summary>{heading}</summary>
      {children}
    </details>
  ),
  GoabFormItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  GoabSkeleton: () => <div data-testid="skeleton" />,
  GoabTextArea: ({ value, onChange }: { value: string; onChange: (detail: { value: string }) => void }) => (
    <textarea value={value} onChange={(event) => onChange({ value: event.target.value })} />
  ),
  GoabIconButton: ({ title, onClick }: { title: string; onClick?: () => void }) => (
    <button type="button" title={title} onClick={onClick} aria-label={title}>
      {title}
    </button>
  ),
  GoabButton: ({
    children,
    onClick,
    disabled,
    testId,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    testId?: string;
  }) => (
    <button type="button" data-testid={testId} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
  GoabBadge: ({ content }: { content: string }) => <span data-testid="badge">{content}</span>,
  GoabIcon: ({ type }: { type: string }) => <span data-icon={type} />,
  GoabRadioGroup: ({
    name,
    value,
    testId,
    onChange,
    children,
  }: {
    name: string;
    value: string;
    testId?: string;
    onChange: (detail: { name: string; value: string }) => void;
    children: React.ReactNode;
  }) => (
    <div
      role="radiogroup"
      data-testid={testId}
      data-value={value}
      onChange={(event) => onChange({ name, value: (event.target as HTMLInputElement).value })}
    >
      {children}
    </div>
  ),
  GoabRadioItem: ({ value, label, description }: { value: string; label: string; description?: string }) => (
    <label>
      <input type="radio" value={value} />
      {label}
      {description && <small>{description}</small>}
    </label>
  ),
}));

function renderChat(message: AgentMessage, renderToolCall?: (toolCall: ToolCall) => React.ReactNode) {
  return render(
    <AgentChat
      threadId="thread-1"
      context={{}}
      messages={[message]}
      onSend={jest.fn()}
      renderToolCall={renderToolCall}
    />,
  );
}

describe('AgentChat', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  it('renders the default welcome message', () => {
    render(<AgentChat threadId="thread-1" context={{}} messages={[]} onSend={jest.fn()} />);

    expect(screen.getByText('How can I help you?')).toBeInTheDocument();
  });

  it('hides the welcome message when it is empty', () => {
    render(<AgentChat threadId="thread-1" context={{}} messages={[]} onSend={jest.fn()} welcomeMessage="" />);

    expect(screen.queryByText('How can I help you?')).not.toBeInTheDocument();
  });

  it('renders the agent reply after completed tool call results', () => {
    renderChat({
      id: 'agent-1',
      threadId: 'thread-1',
      from: 'agent',
      streaming: false,
      content: 'The form is ready in the editor.',
      toolCalls: [
        {
          toolCallId: 'call-1',
          toolName: 'increment-form-schema',
          args: { incrementIndex: 1 },
          result: { success: true },
        },
      ],
    });

    const toolHeading = screen.getByText('Called increment-form-schema tool');
    const reply = screen.getByText('The form is ready in the editor.');

    expect(toolHeading.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders the agent reply after a custom tool call renderer', () => {
    renderChat(
      {
        id: 'agent-1',
        threadId: 'thread-1',
        from: 'agent',
        streaming: false,
        content: 'Saved the first category.',
        toolCalls: [
          {
            toolCallId: 'call-1',
            toolName: 'increment-form-schema',
            args: {},
            result: { success: true },
          },
        ],
      },
      (toolCall) => <div>Saved {String((toolCall.result as { success?: boolean }).success)}</div>,
    );

    const toolResult = screen.getByText('Saved true');
    const reply = screen.getByText('Saved the first category.');

    expect(toolResult.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  describe('slash command hints', () => {
    const commands = [
      { name: 'go', usage: '/go <route>', description: 'Navigate the preview' },
      { name: 'routes', description: 'List routes' },
    ];

    function renderWithCommands(onSend = jest.fn()) {
      render(<AgentChat threadId="thread-1" context={{}} messages={[]} onSend={onSend} commands={commands} />);
      return { onSend, textarea: screen.getByRole('textbox') };
    }

    it('lists all commands when the user types a slash', () => {
      const { textarea } = renderWithCommands();
      fireEvent.change(textarea, { target: { value: '/' } });

      expect(screen.getByText('/go <route>')).toBeInTheDocument();
      expect(screen.getByText('/routes')).toBeInTheDocument();
    });

    it('filters commands by the typed prefix', () => {
      const { textarea } = renderWithCommands();
      fireEvent.change(textarea, { target: { value: '/ro' } });

      expect(screen.queryByText('/go <route>')).not.toBeInTheDocument();
      expect(screen.getByText('/routes')).toBeInTheDocument();
    });

    it('completes the command when a suggestion is clicked', () => {
      const { textarea } = renderWithCommands();
      fireEvent.change(textarea, { target: { value: '/' } });
      fireEvent.click(screen.getByText('/go <route>'));

      expect(textarea).toHaveValue('/go ');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('completes a partial command on Enter instead of sending it', () => {
      const { textarea, onSend } = renderWithCommands();
      fireEvent.change(textarea, { target: { value: '/ro' } });
      fireEvent.keyDown(textarea, { key: 'Enter' });

      expect(onSend).not.toHaveBeenCalled();
      expect(textarea).toHaveValue('/routes ');
    });

    it('sends a complete command on Enter', () => {
      const { textarea, onSend } = renderWithCommands();
      fireEvent.change(textarea, { target: { value: '/routes' } });
      fireEvent.keyDown(textarea, { key: 'Enter' });

      expect(onSend).toHaveBeenCalledWith('thread-1', {}, [{ type: 'text', text: '/routes' }]);
    });

    it('completes the command on Tab', () => {
      const { textarea, onSend } = renderWithCommands();
      fireEvent.change(textarea, { target: { value: '/ro' } });
      fireEvent.keyDown(textarea, { key: 'Tab' });

      expect(onSend).not.toHaveBeenCalled();
      expect(textarea).toHaveValue('/routes ');
    });

    it('leaves Shift+Enter alone while suggestions are shown', () => {
      const { textarea, onSend } = renderWithCommands();
      fireEvent.change(textarea, { target: { value: '/ro' } });
      fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });

      expect(onSend).not.toHaveBeenCalled();
      expect(textarea).toHaveValue('/ro');
    });

    it('shows no suggestions once arguments are being typed or for ordinary text', () => {
      const { textarea } = renderWithCommands();

      fireEvent.change(textarea, { target: { value: '/go /apply' } });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

      fireEvent.change(textarea, { target: { value: 'hello' } });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
  });

  describe('local messages', () => {
    it('marks messages handled by the host app so they can be styled differently', () => {
      render(
        <AgentChat
          threadId="thread-1"
          context={{}}
          messages={[
            { id: 'u1', threadId: 'thread-1', from: 'user', content: [{ type: 'text', text: '/routes' }], local: true },
            {
              id: 'a1',
              threadId: 'thread-1',
              from: 'agent',
              content: 'Local reply',
              toolCalls: [],
              streaming: false,
              local: true,
            },
            { id: 'u2', threadId: 'thread-1', from: 'user', content: [{ type: 'text', text: 'Normal' }] },
          ]}
          onSend={jest.fn()}
        />,
      );

      expect(screen.getByText('/routes').closest('[data-from]')).toHaveAttribute('data-local', 'true');
      expect(screen.getByText('Local reply').closest('[data-from="agent"]')).toHaveAttribute('data-local', 'true');
      expect(screen.getByText('Normal').closest('[data-from]')).not.toHaveAttribute('data-local');
    });
  });

  describe('without commands', () => {
    it('sends a draft starting with a slash on Enter and never shows suggestions', () => {
      const onSend = jest.fn();
      render(<AgentChat threadId="thread-1" context={{}} messages={[]} onSend={onSend} />);
      const textarea = screen.getByRole('textbox');

      fireEvent.change(textarea, { target: { value: '/etc/hosts' } });
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

      fireEvent.keyDown(textarea, { key: 'Enter' });
      expect(onSend).toHaveBeenCalledWith('thread-1', {}, [{ type: 'text', text: '/etc/hosts' }]);
    });

    it('does not intercept a bare slash on Enter or Tab', () => {
      const onSend = jest.fn();
      render(<AgentChat threadId="thread-1" context={{}} messages={[]} onSend={onSend} />);
      const textarea = screen.getByRole('textbox');

      fireEvent.change(textarea, { target: { value: '/' } });
      fireEvent.keyDown(textarea, { key: 'Tab' });
      expect(textarea).toHaveValue('/');

      fireEvent.keyDown(textarea, { key: 'Enter' });
      expect(onSend).toHaveBeenCalledWith('thread-1', {}, [{ type: 'text', text: '/' }]);
    });
  });

  describe('reply usage', () => {
    const finishedReply: AgentMessage = {
      id: 'agent-1',
      threadId: 'thread-1',
      from: 'agent',
      streaming: false,
      content: 'The core realm has three clients.',
      toolCalls: [],
      usage: {
        contextTokens: 36000,
        contextWindowTokens: 256000,
        totalTokens: 111000,
        outputTokens: 1400,
        modelCalls: 3,
      },
    };

    function renderWithUsage(message: AgentMessage, showUsage: boolean) {
      return render(
        <AgentChat threadId="thread-1" context={{}} messages={[message]} onSend={jest.fn()} showUsage={showUsage} />,
      );
    }

    it('shows what a finished reply used when asked to', () => {
      // Act
      renderWithUsage(finishedReply, true);

      // Assert
      expect(screen.getByTestId('agent-message-usage')).toHaveTextContent('About 111k tokens · 3 model calls');
    });

    it('leaves usage out unless asked to show it', () => {
      // Act
      renderWithUsage(finishedReply, false);

      // Assert
      expect(screen.queryByTestId('agent-message-usage')).not.toBeInTheDocument();
    });

    it('leaves usage out while the reply is still streaming', () => {
      // Act
      renderWithUsage({ ...finishedReply, streaming: true }, true);

      // Assert
      expect(screen.queryByTestId('agent-message-usage')).not.toBeInTheDocument();
    });
  });

  describe('reply caption', () => {
    const guideAnswer: AgentMessage = {
      id: 'guide-answer-1',
      threadId: 'thread-1',
      from: 'agent',
      streaming: false,
      content: 'Access tokens last 5 minutes by default.',
      caption: 'From the Access Service guide (no AI used)',
      toolCalls: [],
    };

    function renderWithCaption(message: AgentMessage, showUsage = false) {
      return render(
        <AgentChat threadId="thread-1" context={{}} messages={[message]} onSend={jest.fn()} showUsage={showUsage} />,
      );
    }

    it('shows the caption of a finished reply', () => {
      // Act
      renderWithCaption(guideAnswer);

      // Assert
      expect(screen.getByTestId('agent-message-caption')).toHaveTextContent(
        'From the Access Service guide (no AI used)',
      );
    });

    it('shows the caption under the reply', () => {
      // Arrange
      renderWithCaption(guideAnswer);

      // Act
      const position = screen
        .getByText('Access tokens last 5 minutes by default.')
        .compareDocumentPosition(screen.getByTestId('agent-message-caption'));

      // Assert
      expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('shows the caption under the usage of a reply that has both', () => {
      // Arrange
      renderWithCaption(
        {
          ...guideAnswer,
          usage: {
            contextTokens: 9000,
            contextWindowTokens: 256000,
            totalTokens: 9400,
            outputTokens: 400,
            modelCalls: 1,
          },
        },
        true,
      );

      // Act
      const position = screen
        .getByTestId('agent-message-usage')
        .compareDocumentPosition(screen.getByTestId('agent-message-caption'));

      // Assert
      expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('leaves the caption out while the reply is still streaming', () => {
      // Act
      renderWithCaption({ ...guideAnswer, streaming: true });

      // Assert
      expect(screen.queryByTestId('agent-message-caption')).not.toBeInTheDocument();
    });

    it('shows no caption for a reply without one', () => {
      // Act
      renderWithCaption({ ...guideAnswer, caption: undefined });

      // Assert
      expect(screen.queryByTestId('agent-message-caption')).not.toBeInTheDocument();
    });
  });

  it('shows the status it is given above the message box', () => {
    // Act
    render(
      <AgentChat
        threadId="thread-1"
        context={{}}
        messages={[]}
        onSend={jest.fn()}
        status={<div data-testid="chat-status">Context 14%</div>}
      />,
    );

    // Assert
    expect(screen.getByTestId('chat-status')).toHaveTextContent('Context 14%');
  });
});

describe('AgentChat waiting for the AI service', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  it('says the reply is waiting for the AI service, and for about how long', () => {
    // Act
    renderChat({
      id: 'reply-1',
      threadId: 'thread-1',
      from: 'agent',
      streaming: true,
      content: '',
      toolCalls: [],
      waitingMs: 30000,
    });

    // Assert
    expect(screen.getByText('The AI service is busy. Waiting about 30 seconds, then carrying on…')).toBeInTheDocument();
  });
});

describe('AgentChat errors', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  const replyWith = (error: AgentMessage['errors'][number]): AgentMessage => ({
    id: 'reply-1',
    threadId: 'thread-1',
    from: 'agent',
    streaming: false,
    content: '',
    toolCalls: [],
    errors: [error],
  });

  it('shows a busy AI service as a notice, without technical details', () => {
    // Act
    renderChat(
      replyWith({
        type: 'error',
        code: 'RATE_LIMITED',
        message: 'The AI service is busy right now. Please try again within 5 minutes.',
        details: { code: 'RATE_LIMITED' },
      }),
    );

    // Assert
    const notice = screen.getByTestId('agent-error');
    expect(notice).toHaveAttribute('data-kind', 'service');
    expect(notice).toHaveTextContent(
      'AI service busy: The AI service is busy right now. Please try again within 5 minutes.',
    );
    expect(notice.querySelector('pre')).toBeNull();
  });

  it('shows an unavailable AI service as a notice', () => {
    // Act
    renderChat(
      replyWith({ type: 'error', code: 'MODEL_ERROR', message: "The AI service isn't responding right now." }),
    );

    // Assert
    expect(screen.getByTestId('agent-error')).toHaveTextContent('AI service unavailable:');
  });

  it('keeps other errors as errors, with their details', () => {
    // Act
    renderChat(
      replyWith({ type: 'tripwire', message: 'Prompt injection detected.', details: { processorId: 'guard' } }),
    );

    // Assert
    const error = screen.getByTestId('agent-error');
    expect(error).toHaveAttribute('data-kind', 'error');
    expect(error).toHaveTextContent('Request Blocked: Prompt injection detected.');
    expect(error.querySelector('pre')).toHaveTextContent('"processorId": "guard"');
  });
});

const BIG_FORM_REQUEST = 'Build a benefits application form from the attached 40-page guide.';
const BIG_REQUEST_REASON = 'The attached guide is about 40 pages, so the form will have about 12 pages.';
const bigQueueable: RequestSize = { size: 'big', queueable: true, reason: BIG_REQUEST_REASON };

describe('AgentChat big request hint', () => {
  const SIZE_CHECK_DELAY_MS = 600;

  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function renderWithSizeCheck(
    checkSize: jest.Mock | undefined,
    { onSend = jest.fn(), disabled = false, onAttachmentUpload = undefined } = {},
  ) {
    const view = render(
      <AgentChat
        threadId="thread-1"
        context={{ formDefinitionId: 'benefits-application' }}
        messages={[]}
        onSend={onSend}
        disabled={disabled}
        checkSize={checkSize}
        onAttachmentUpload={onAttachmentUpload}
      />,
    );
    return { ...view, onSend, textarea: screen.getByRole('textbox') };
  }

  async function waitForSizeCheck(ms = SIZE_CHECK_DELAY_MS) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  }

  async function typeAndPause(textarea: HTMLElement, text: string) {
    fireEvent.change(textarea, { target: { value: text } });
    await waitForSizeCheck();
  }

  it('waits for the user to pause before checking the size', async () => {
    // Arrange
    const checkSize = jest.fn().mockResolvedValue(bigQueueable);
    const { textarea } = renderWithSizeCheck(checkSize);
    fireEvent.change(textarea, { target: { value: BIG_FORM_REQUEST } });

    // Act
    await waitForSizeCheck(SIZE_CHECK_DELAY_MS - 1);

    // Assert
    expect(checkSize).not.toHaveBeenCalled();
  });

  it('checks the size of the message once the user pauses', async () => {
    // Arrange
    const checkSize = jest.fn().mockResolvedValue(bigQueueable);
    const { textarea } = renderWithSizeCheck(checkSize);

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(checkSize).toHaveBeenCalledWith([{ type: 'text', text: BIG_FORM_REQUEST }]);
  });

  it('checks the size only once while the user keeps typing', async () => {
    // Arrange
    const checkSize = jest.fn().mockResolvedValue(bigQueueable);
    const { textarea } = renderWithSizeCheck(checkSize);
    fireEvent.change(textarea, { target: { value: 'Build a benefits' } });
    await waitForSizeCheck(SIZE_CHECK_DELAY_MS / 2);

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(checkSize).toHaveBeenCalledTimes(1);
  });

  it('checks the message as it reads when the user pauses', async () => {
    // Arrange
    const checkSize = jest.fn().mockResolvedValue(bigQueueable);
    const { textarea } = renderWithSizeCheck(checkSize);
    fireEvent.change(textarea, { target: { value: 'Build a benefits' } });
    await waitForSizeCheck(SIZE_CHECK_DELAY_MS / 2);

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(checkSize).toHaveBeenLastCalledWith([{ type: 'text', text: BIG_FORM_REQUEST }]);
  });

  it('checks the size of attached files with the text', async () => {
    // Arrange
    const checkSize = jest.fn().mockResolvedValue(bigQueueable);
    const onAttachmentUpload = jest.fn().mockResolvedValue({
      urn: 'urn:ads:platform:file-service:v1:/files/benefits-guide',
      filename: 'benefits-guide.pdf',
      type: 'file',
    });
    const { container, textarea } = renderWithSizeCheck(checkSize, { onAttachmentUpload });
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [new File(['%PDF'], 'benefits-guide.pdf')] } });
    });

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(checkSize).toHaveBeenLastCalledWith([
      { type: 'text', text: BIG_FORM_REQUEST },
      { type: 'file', data: 'urn:ads:platform:file-service:v1:/files/benefits-guide' },
    ]);
  });

  it('does not check an empty message', async () => {
    // Arrange
    const checkSize = jest.fn().mockResolvedValue(bigQueueable);
    renderWithSizeCheck(checkSize);

    // Act
    await waitForSizeCheck();

    // Assert
    expect(checkSize).not.toHaveBeenCalled();
  });

  it('shows no hint when the host does not check sizes', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(undefined);

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(screen.queryByTestId('request-size-hint')).not.toBeInTheDocument();
  });

  it('flags a big request that will be queued', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue(bigQueueable));

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(screen.getByTestId('request-size-hint')).toHaveTextContent('Big request');
  });

  it('says a big request will run in the background', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue(bigQueueable));

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(screen.getByTestId('request-size-hint')).toHaveTextContent('This will run in the background.');
  });

  it('labels the send button of a big request "Send to queue"', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue(bigQueueable));

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(screen.getByTestId('agent-send-to-queue')).toHaveTextContent('Send to queue');
  });

  test.each<[string, RequestSize]>([
    ['a small request', { size: 'small', queueable: true }],
    ['a big request for an agent that never queues', { size: 'big', queueable: false }],
  ])('shows no hint for %s', async (_case, size) => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue(size));

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(screen.queryByTestId('request-size-hint')).not.toBeInTheDocument();
  });

  it('sends the message when the user picks "Send to queue"', async () => {
    // Arrange
    const { textarea, onSend } = renderWithSizeCheck(jest.fn().mockResolvedValue(bigQueueable));
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Act
    fireEvent.click(screen.getByTestId('agent-send-to-queue'));

    // Assert
    expect(onSend).toHaveBeenCalledWith('thread-1', { formDefinitionId: 'benefits-application' }, [
      { type: 'text', text: BIG_FORM_REQUEST },
    ]);
  });

  it('disables "Send to queue" while the chat is disabled', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue(bigQueueable), { disabled: true });

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(screen.getByTestId('agent-send-to-queue')).toBeDisabled();
  });

  it('keeps the reason a request is big hidden until asked', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue(bigQueueable));

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(screen.queryByText(BIG_REQUEST_REASON)).not.toBeInTheDocument();
  });

  it('shows why the request is big when the user asks "Why?"', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue(bigQueueable));
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Why?' }));

    // Assert
    expect(screen.getByText(BIG_REQUEST_REASON)).toBeInTheDocument();
  });

  it('marks "Why?" as expanded while the reason is shown', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue(bigQueueable));
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Why?' }));

    // Assert
    expect(screen.getByRole('button', { name: 'Why?' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('hides the reason again on a second "Why?"', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue(bigQueueable));
    await typeAndPause(textarea, BIG_FORM_REQUEST);
    fireEvent.click(screen.getByRole('button', { name: 'Why?' }));

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Why?' }));

    // Assert
    expect(screen.queryByText(BIG_REQUEST_REASON)).not.toBeInTheDocument();
  });

  it('offers no "Why?" when agent-service gives no reason', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue({ size: 'big', queueable: true }));

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(screen.queryByRole('button', { name: 'Why?' })).not.toBeInTheDocument();
  });

  it('leaves the message unflagged when the size check fails', async () => {
    // Arrange
    const checkSize = jest.fn().mockRejectedValue(new Error('Request failed with status code 503'));
    const { textarea } = renderWithSizeCheck(checkSize);

    // Act
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Assert
    expect(screen.queryByTestId('request-size-hint')).not.toBeInTheDocument();
  });

  it('drops an earlier hint when a later size check fails', async () => {
    // Arrange
    const checkSize = jest
      .fn()
      .mockResolvedValueOnce(bigQueueable)
      .mockRejectedValueOnce(new Error('Request failed with status code 503'));
    const { textarea } = renderWithSizeCheck(checkSize);
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Act
    await typeAndPause(textarea, `${BIG_FORM_REQUEST} Add a dependants page.`);

    // Assert
    expect(screen.queryByTestId('request-size-hint')).not.toBeInTheDocument();
  });

  it('drops the hint once the message is cleared', async () => {
    // Arrange
    const { textarea } = renderWithSizeCheck(jest.fn().mockResolvedValue(bigQueueable));
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Act
    fireEvent.change(textarea, { target: { value: '' } });

    // Assert
    expect(screen.queryByTestId('request-size-hint')).not.toBeInTheDocument();
  });

  it('ignores the answer to a size check for a message the user has since changed', async () => {
    // Arrange
    let answerFirstCheck: (size: RequestSize) => void = () => undefined;
    const checkSize = jest
      .fn()
      .mockReturnValueOnce(
        new Promise<RequestSize>((resolve) => {
          answerFirstCheck = resolve;
        }),
      )
      .mockResolvedValueOnce({ size: 'small', queueable: true });
    const { textarea } = renderWithSizeCheck(checkSize);
    await typeAndPause(textarea, BIG_FORM_REQUEST);
    await typeAndPause(textarea, 'Add a date of birth field.');

    // Act
    await act(async () => answerFirstCheck(bigQueueable));

    // Assert
    expect(screen.queryByTestId('request-size-hint')).not.toBeInTheDocument();
  });

  it('keeps the hint for the message as it reads now when a check of an earlier version fails late', async () => {
    // Arrange
    let failFirstCheck: (error: Error) => void = () => undefined;
    const checkSize = jest
      .fn()
      .mockReturnValueOnce(
        new Promise<RequestSize>((_resolve, reject) => {
          failFirstCheck = reject;
        }),
      )
      .mockResolvedValueOnce(bigQueueable);
    const { textarea } = renderWithSizeCheck(checkSize);
    await typeAndPause(textarea, 'Build a benefits application form.');
    await typeAndPause(textarea, BIG_FORM_REQUEST);

    // Act
    await act(async () => failFirstCheck(new Error('Request failed with status code 503')));

    // Assert
    expect(screen.getByTestId('request-size-hint')).toBeInTheDocument();
  });
});

const JOB_ID = 'job-form-build-1';

// Built from local time parts so the expected clock times hold in any time zone.
const localIso = (hours: number, minutes: number) => new Date(2026, 10, 23, hours, minutes).toISOString();

const buildQuestion: UserMessage = {
  id: 'question-1',
  threadId: 'thread-1',
  from: 'user',
  content: [{ type: 'text', text: BIG_FORM_REQUEST }],
};

const waitingReply: QueuedReply = {
  job: { id: JOB_ID, status: 'queued', timing: 'soon', position: 2, estimatedStart: localIso(15, 40) },
  reason: 'This form has about 12 pages.',
};

function queuedAgentReply(queued: QueuedReply): AgentMessage {
  return {
    id: 'reply-1',
    threadId: 'thread-1',
    from: 'agent',
    streaming: false,
    content: 'Reply text that a queued request replaces',
    toolCalls: [],
    queued,
  };
}

describe('AgentChat queued request', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  interface QueuedCardProps {
    onQueuedTimingChange?: jest.Mock;
    onQueuedCancel?: jest.Mock;
    queuedRequestHref?: (jobId: string) => string;
  }

  const requestPath = (jobId: string) => `/admin/ai-requests/${jobId}`;

  function renderQueued(
    queued: QueuedReply,
    props: QueuedCardProps = {
      onQueuedTimingChange: jest.fn(),
      onQueuedCancel: jest.fn(),
      queuedRequestHref: requestPath,
    },
  ) {
    render(
      <AgentChat
        threadId="thread-1"
        context={{}}
        messages={[buildQuestion, queuedAgentReply(queued)]}
        onSend={jest.fn()}
        {...props}
      />,
    );
    return { ...props, card: screen.getByTestId('queued-request') };
  }

  const runningReply: QueuedReply = {
    job: {
      id: JOB_ID,
      status: 'running',
      timing: 'soon',
      startedAt: localIso(15, 41),
      progress: {
        message: 'Page 5 of 12 — Dependants',
        total: 12,
        saved: 4,
        steps: [
          { index: 1, label: 'Applicant', status: 'saved' },
          { index: 2, label: 'Contact details', status: 'saved' },
          { index: 3, label: 'Income', status: 'failed' },
          { index: 4, label: 'Dependants', status: 'running' },
          { index: 5, label: 'Spouse or partner', status: 'pending' },
          { index: 6, label: 'Housing', status: 'pending' },
          { index: 7, label: 'Assets', status: 'pending' },
          { index: 8, label: 'Review', status: 'pending' },
        ],
      },
    },
  };

  describe('while it waits', () => {
    it('shows the request in place of the reply', () => {
      // Act
      renderQueued(waitingReply);

      // Assert
      expect(screen.queryByText('Reply text that a queued request replaces')).not.toBeInTheDocument();
    });

    it('says the message was added to the queue', () => {
      // Act
      const { card } = renderQueued(waitingReply);

      // Assert
      expect(within(card).getByRole('heading')).toHaveTextContent('Added to the queue');
    });

    it('says why the request was queued and why it runs in the background', () => {
      // Act
      const { card } = renderQueued(waitingReply);

      // Assert
      expect(card).toHaveTextContent(
        "This form has about 12 pages. The AI service gives everyone 100,000 tokens every 5 minutes, so this runs in the background where it won't slow anyone down.",
      );
    });

    it('says the user can close the page', () => {
      // Act
      const { card } = renderQueued(waitingReply);

      // Assert
      expect(card).toHaveTextContent("You can close this page — we'll let you know when it's ready.");
    });

    it('shows when the request is set to run', () => {
      // Act
      renderQueued(waitingReply);

      // Assert
      expect(screen.getByTestId('queued-request-timing')).toHaveAttribute('data-value', 'soon');
    });

    it('says about when the request likely starts', () => {
      // Act
      renderQueued(waitingReply);

      // Assert
      expect(screen.getByText('Likely starts around 3:40 PM')).toBeInTheDocument();
    });

    it('says when quiet hours are', () => {
      // Act
      renderQueued(waitingReply);

      // Assert
      expect(screen.getByText('7 PM – 7 AM, when the AI service is free')).toBeInTheDocument();
    });

    it('changes the request to run tonight when the user picks quiet hours', () => {
      // Arrange
      const { onQueuedTimingChange } = renderQueued(waitingReply);

      // Act
      fireEvent.click(screen.getByLabelText(/Tonight, in quiet hours/));

      // Assert
      expect(onQueuedTimingChange).toHaveBeenCalledWith(JOB_ID, 'tonight');
    });

    it('shows the picked timing right away, before agent-service answers', () => {
      // Arrange
      renderQueued(waitingReply);

      // Act
      fireEvent.click(screen.getByLabelText(/Tonight, in quiet hours/));

      // Assert
      expect(screen.getByTestId('queued-request-timing')).toHaveAttribute('data-value', 'tonight');
    });

    it("puts the timing back when agent-service didn't change it", async () => {
      // Arrange
      renderQueued(waitingReply, { onQueuedTimingChange: jest.fn().mockResolvedValue(false) });

      // Act
      fireEvent.click(screen.getByLabelText(/Tonight, in quiet hours/));

      // Assert
      await waitFor(() => expect(screen.getByTestId('queued-request-timing')).toHaveAttribute('data-value', 'soon'));
    });

    it('offers no timing choice when the host cannot change it', () => {
      // Act
      renderQueued(waitingReply, { onQueuedCancel: jest.fn(), queuedRequestHref: requestPath });

      // Assert
      expect(screen.queryByTestId('queued-request-timing')).not.toBeInTheDocument();
    });

    it('cancels the request when the user picks "Cancel request"', () => {
      // Arrange
      const { onQueuedCancel } = renderQueued(waitingReply);

      // Act
      fireEvent.click(screen.getByTestId('queued-request-cancel'));

      // Assert
      expect(onQueuedCancel).toHaveBeenCalledWith(JOB_ID);
    });

    it('links to the request among the AI requests', () => {
      // Act
      renderQueued(waitingReply);

      // Assert
      expect(screen.getByRole('link', { name: 'View in AI requests' })).toHaveAttribute(
        'href',
        '/admin/ai-requests/job-form-build-1',
      );
    });

    it('links to the request within the app when shown inside its router', () => {
      // Act
      render(
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AgentChat
            threadId="thread-1"
            context={{}}
            messages={[buildQuestion, queuedAgentReply(waitingReply)]}
            onSend={jest.fn()}
            queuedRequestHref={requestPath}
          />
        </MemoryRouter>,
      );

      // Assert
      expect(screen.getByRole('link', { name: 'View in AI requests' })).toHaveAttribute(
        'href',
        '/admin/ai-requests/job-form-build-1',
      );
    });

    it('offers neither link nor cancel when the host provides neither', () => {
      // Act
      const { card } = renderQueued(waitingReply, {});

      // Assert
      expect(within(card).queryAllByRole('button')).toHaveLength(0);
    });
  });

  describe('while it runs', () => {
    it('says the request is running in the background', () => {
      // Act
      const { card } = renderQueued(runningReply);

      // Assert
      expect(within(card).getByRole('heading')).toHaveTextContent('Running in the background');
    });

    it('says when the request started', () => {
      // Act
      const { card } = renderQueued(runningReply);

      // Assert
      expect(card).toHaveTextContent('Started 3:41 PM');
    });

    it('shows how much of the request is done', () => {
      // Act
      renderQueued(runningReply);

      // Assert
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33');
    });

    it('says where the request is', () => {
      // Act
      const { card } = renderQueued(runningReply);

      // Assert
      expect(card).toHaveTextContent('Page 5 of 12 — Dependants');
    });

    it('lists the steps reached so far and the next two', () => {
      // Act
      const { card } = renderQueued(runningReply);

      // Assert
      expect(within(card).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
        'Applicant',
        'Contact details',
        'Income',
        'Dependants',
        'Spouse or partner',
        'Housing',
        '… and 2 more',
      ]);
    });

    it('marks each step with how it went', () => {
      // Act
      const { card } = renderQueued(runningReply);

      // Assert
      expect(within(card).getByText('Income')).toHaveAttribute('data-status', 'failed');
    });

    it('shows no progress bar while the total is not known', () => {
      // Arrange
      const starting: QueuedReply = {
        job: { ...runningReply.job, progress: { message: 'Reading the attached guide' } },
      };

      // Act
      renderQueued(starting);

      // Assert
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });

    it('still lets the user cancel the request', () => {
      // Arrange
      const { onQueuedCancel } = renderQueued(runningReply);

      // Act
      fireEvent.click(screen.getByTestId('queued-request-cancel'));

      // Assert
      expect(onQueuedCancel).toHaveBeenCalledWith(JOB_ID);
    });

    it('offers no timing choice once the request is running', () => {
      // Act
      renderQueued(runningReply);

      // Assert
      expect(screen.queryByTestId('queued-request-timing')).not.toBeInTheDocument();
    });
  });

  describe('once it has finished', () => {
    test.each<[QueuedReply['job']['status'], string]>([
      ['review', 'Ready to review'],
      ['done', 'Done'],
      ['cancelled', 'Cancelled'],
    ])('says a %s request is "%s"', (status, text) => {
      // Act
      const { card } = renderQueued({ job: { ...runningReply.job, status } });

      // Assert
      expect(card).toHaveTextContent(text);
    });

    it('says why a failed request did not finish', () => {
      // Arrange
      const failed: QueuedReply = {
        job: { ...runningReply.job, status: 'failed', error: 'The AI service stayed busy all night.' },
      };

      // Act
      const { card } = renderQueued(failed);

      // Assert
      expect(card).toHaveTextContent("Didn't finish: The AI service stayed busy all night.");
    });

    it('still links to the request among the AI requests', () => {
      // Act
      renderQueued({ job: { ...runningReply.job, status: 'review' } });

      // Assert
      expect(screen.getByRole('link', { name: 'View in AI requests' })).toHaveAttribute(
        'href',
        '/admin/ai-requests/job-form-build-1',
      );
    });

    it('no longer offers to cancel the request', () => {
      // Act
      renderQueued({ job: { ...runningReply.job, status: 'done' } });

      // Assert
      expect(screen.queryByTestId('queued-request-cancel')).not.toBeInTheDocument();
    });

    it('shows no link when the host gives none', () => {
      // Act
      renderQueued({ job: { ...runningReply.job, status: 'done' } }, {});

      // Assert
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });
});

describe('AgentChat "Add to the queue"', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  const busyReply = (id = 'busy-reply-1', overrides: Partial<AgentMessage> = {}): AgentMessage => ({
    id,
    threadId: 'thread-1',
    from: 'agent',
    streaming: false,
    content: '',
    toolCalls: [],
    errors: [
      {
        type: 'error',
        code: 'RATE_LIMITED',
        message: 'The AI service is busy right now. Please try again within 5 minutes.',
      },
    ],
    ...overrides,
  });
  const followUp: UserMessage = {
    id: 'question-2',
    threadId: 'thread-1',
    from: 'user',
    content: [{ type: 'text', text: 'Add a dependants page as well.' }],
  };
  const answer: AgentMessage = {
    id: 'answer-1',
    threadId: 'thread-1',
    from: 'agent',
    streaming: false,
    content: 'Added a dependants page.',
    toolCalls: [],
  };

  function renderChatEndingWith(messages: (UserMessage | AgentMessage)[], onQueueRequest: jest.Mock | undefined) {
    render(
      <AgentChat
        threadId="thread-1"
        context={{}}
        messages={messages}
        onSend={jest.fn()}
        onQueueRequest={onQueueRequest}
      />,
    );
  }

  it('offers to queue the question when the busy AI service could not answer it', () => {
    // Act
    renderChatEndingWith([buildQuestion, busyReply()], jest.fn());

    // Assert
    expect(screen.getByTestId('agent-queue-offer')).toHaveTextContent(
      "The AI service is very busy. Add to the queue and we'll let you know when it's done.",
    );
  });

  it('queues the question the busy AI service could not answer', () => {
    // Arrange
    const onQueueRequest = jest.fn();
    renderChatEndingWith([buildQuestion, busyReply()], onQueueRequest);

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Add to the queue' }));

    // Assert
    expect(onQueueRequest).toHaveBeenCalledWith(buildQuestion);
  });

  it('queues the latest question when the chat had earlier ones', () => {
    // Arrange
    const onQueueRequest = jest.fn();
    renderChatEndingWith([buildQuestion, answer, followUp, busyReply()], onQueueRequest);

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Add to the queue' }));

    // Assert
    expect(onQueueRequest).toHaveBeenCalledWith(followUp);
  });

  it('does not offer the queue when the host cannot queue questions', () => {
    // Act
    renderChatEndingWith([buildQuestion, busyReply()], undefined);

    // Assert
    expect(screen.queryByTestId('agent-queue-offer')).not.toBeInTheDocument();
  });

  it('does not offer the queue for a reply that failed for another reason', () => {
    // Arrange
    const unavailable = busyReply('reply-1', {
      errors: [{ type: 'error', code: 'MODEL_ERROR', message: "The AI service isn't responding right now." }],
    });

    // Act
    renderChatEndingWith([buildQuestion, unavailable], jest.fn());

    // Assert
    expect(screen.queryByTestId('agent-queue-offer')).not.toBeInTheDocument();
  });

  it('does not offer the queue once the chat has moved on', () => {
    // Act
    renderChatEndingWith([buildQuestion, busyReply(), followUp, answer], jest.fn());

    // Assert
    expect(screen.queryByTestId('agent-queue-offer')).not.toBeInTheDocument();
  });

  it('does not offer the queue while the question is sent again', () => {
    // Act
    renderChatEndingWith([buildQuestion, busyReply(), followUp], jest.fn());

    // Assert
    expect(screen.queryByTestId('agent-queue-offer')).not.toBeInTheDocument();
  });

  it('does not offer the queue while the busy reply is still streaming', () => {
    // Act
    renderChatEndingWith([buildQuestion, busyReply('busy-reply-1', { streaming: true })], jest.fn());

    // Assert
    expect(screen.queryByTestId('agent-queue-offer')).not.toBeInTheDocument();
  });

  it('does not offer the queue for a chat that ends on a reply answered right away', () => {
    // Act
    renderChatEndingWith([buildQuestion, answer], jest.fn());

    // Assert
    expect(screen.queryByTestId('agent-queue-offer')).not.toBeInTheDocument();
  });
});

describe('AgentChat Chats menu', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = jest.fn();
  });

  const earlierChats: ChatSummary[] = [
    { threadId: 'thread-1', title: 'Build a benefits application form', updatedAt: '2025-03-14T12:00:00.000Z' },
    {
      threadId: 'thread-2',
      title: 'Add a dependants page',
      updatedAt: '2025-03-13T12:00:00.000Z',
      jobStatus: 'review',
    },
    { threadId: 'thread-3', updatedAt: '2025-03-12T12:00:00.000Z' },
  ];

  function chatHistory(load: jest.Mock = jest.fn().mockResolvedValue(earlierChats), about?: string) {
    return { load, onSelect: jest.fn(), onNew: jest.fn(), about } satisfies AgentChatHistory;
  }

  function renderWithChats(chats: AgentChatHistory | undefined) {
    render(<AgentChat threadId="thread-1" context={{}} messages={[]} onSend={jest.fn()} chats={chats} />);
  }

  async function openMenu() {
    await act(async () => {
      fireEvent.click(screen.getByTestId('agent-chats'));
    });
    return screen.getByTestId('agent-chats-menu');
  }

  it('offers no Chats menu when the host has no earlier chats to offer', () => {
    // Act
    renderWithChats(undefined);

    // Assert
    expect(screen.queryByTestId('agent-chats')).not.toBeInTheDocument();
  });

  it('keeps the menu closed until the user opens it', () => {
    // Act
    renderWithChats(chatHistory());

    // Assert
    expect(screen.queryByTestId('agent-chats-menu')).not.toBeInTheDocument();
  });

  it('does not load the chats until the menu opens', () => {
    // Arrange
    const history = chatHistory();

    // Act
    renderWithChats(history);

    // Assert
    expect(history.load).not.toHaveBeenCalled();
  });

  it('loads the chats when the menu opens', async () => {
    // Arrange
    const history = chatHistory();
    renderWithChats(history);

    // Act
    await openMenu();

    // Assert
    expect(history.load).toHaveBeenCalledTimes(1);
  });

  it('says the chats are loading until they arrive', async () => {
    // Arrange
    renderWithChats(chatHistory(jest.fn().mockReturnValue(new Promise(() => undefined))));

    // Act
    const menu = await openMenu();

    // Assert
    expect(menu).toHaveTextContent('Loading your chats…');
  });

  it('lists the earlier chats by title', async () => {
    // Arrange
    renderWithChats(chatHistory());

    // Act
    const menu = await openMenu();

    // Assert
    expect(within(menu).getAllByRole('listitem').map((item) => item.querySelector('strong')?.textContent)).toEqual([
      'Build a benefits application form',
      'Add a dependants page',
      'Untitled chat',
    ]);
  });

  it('says when each chat last changed', async () => {
    // Arrange
    renderWithChats(chatHistory());

    // Act
    const menu = await openMenu();

    // Assert
    expect(within(menu).getByText('Mar 14')).toBeInTheDocument();
  });

  it('marks a chat whose request is ready to review', async () => {
    // Arrange
    renderWithChats(chatHistory());

    // Act
    const menu = await openMenu();

    // Assert
    expect(within(within(menu).getAllByRole('listitem')[1]).getByTestId('badge')).toHaveTextContent(
      'Ready to review',
    );
  });

  it('marks the chat shown now as current', async () => {
    // Arrange
    renderWithChats(chatHistory());

    // Act
    const menu = await openMenu();

    // Assert
    expect(within(menu).getByRole('button', { name: /Build a benefits application form/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('does not mark the other chats as current', async () => {
    // Arrange
    renderWithChats(chatHistory());

    // Act
    const menu = await openMenu();

    // Assert
    expect(within(menu).getByRole('button', { name: /Add a dependants page/ })).not.toHaveAttribute('aria-current');
  });

  it('says the chats could not be loaded when loading fails', async () => {
    // Arrange
    renderWithChats(chatHistory(jest.fn().mockRejectedValue(new Error('Request failed with status code 503'))));

    // Act
    const menu = await openMenu();

    // Assert
    expect(menu).toHaveTextContent("Couldn't load your chats. Try again later.");
  });

  it('says when there are no earlier chats', async () => {
    // Arrange
    renderWithChats(chatHistory(jest.fn().mockResolvedValue([])));

    // Act
    const menu = await openMenu();

    // Assert
    expect(menu).toHaveTextContent('No earlier chats yet.');
  });

  it('says which chats are listed and how long they are kept', async () => {
    // Arrange
    renderWithChats(chatHistory(undefined, 'this form'));

    // Act
    const menu = await openMenu();

    // Assert
    expect(menu).toHaveTextContent('Only your chats about this form. Kept for 14 days.');
  });

  it('says the chats are about the template when the host does not say', async () => {
    // Arrange
    renderWithChats(chatHistory());

    // Act
    const menu = await openMenu();

    // Assert
    expect(menu).toHaveTextContent('Only your chats about this template. Kept for 14 days.');
  });

  it('opens an earlier chat the user picks', async () => {
    // Arrange
    const history = chatHistory();
    renderWithChats(history);
    const menu = await openMenu();

    // Act
    fireEvent.click(within(menu).getByRole('button', { name: /Add a dependants page/ }));

    // Assert
    expect(history.onSelect).toHaveBeenCalledWith('thread-2');
  });

  it('closes the menu once a chat is picked', async () => {
    // Arrange
    renderWithChats(chatHistory());
    const menu = await openMenu();

    // Act
    fireEvent.click(within(menu).getByRole('button', { name: /Add a dependants page/ }));

    // Assert
    expect(screen.queryByTestId('agent-chats-menu')).not.toBeInTheDocument();
  });

  it('does not reopen the chat shown now when the user picks it', async () => {
    // Arrange
    const history = chatHistory();
    renderWithChats(history);
    const menu = await openMenu();

    // Act
    fireEvent.click(within(menu).getByRole('button', { name: /Build a benefits application form/ }));

    // Assert
    expect(history.onSelect).not.toHaveBeenCalled();
  });

  it('starts a new chat when the user picks "New chat"', async () => {
    // Arrange
    const history = chatHistory();
    renderWithChats(history);
    await openMenu();

    // Act
    fireEvent.click(screen.getByTestId('agent-chats-new'));

    // Assert
    expect(history.onNew).toHaveBeenCalledTimes(1);
  });

  it('closes the menu once a new chat is started', async () => {
    // Arrange
    renderWithChats(chatHistory());
    await openMenu();

    // Act
    fireEvent.click(screen.getByTestId('agent-chats-new'));

    // Assert
    expect(screen.queryByTestId('agent-chats-menu')).not.toBeInTheDocument();
  });

  it('loads the chats again each time the menu opens', async () => {
    // Arrange
    const history = chatHistory();
    renderWithChats(history);
    await openMenu();
    fireEvent.click(screen.getByTestId('agent-chats'));

    // Act
    await openMenu();

    // Assert
    expect(history.load).toHaveBeenCalledTimes(2);
  });

  it('closes the menu on Escape', async () => {
    // Arrange
    renderWithChats(chatHistory());
    await openMenu();

    // Act
    fireEvent.keyDown(document, { key: 'Escape' });

    // Assert
    expect(screen.queryByTestId('agent-chats-menu')).not.toBeInTheDocument();
  });

  it('closes the menu when the user clicks outside it', async () => {
    // Arrange
    renderWithChats(chatHistory());
    await openMenu();

    // Act
    fireEvent.mouseDown(screen.getByRole('textbox'));

    // Assert
    expect(screen.queryByTestId('agent-chats-menu')).not.toBeInTheDocument();
  });

  it('keeps the menu open when the user clicks inside it', async () => {
    // Arrange
    renderWithChats(chatHistory());
    const menu = await openMenu();

    // Act
    fireEvent.mouseDown(menu);

    // Assert
    expect(screen.getByTestId('agent-chats-menu')).toBeInTheDocument();
  });

  it('ignores chats from an earlier opening of the menu that arrive late', async () => {
    // Arrange
    let answerFirstLoad: (chats: ChatSummary[]) => void = () => undefined;
    const load = jest
      .fn()
      .mockReturnValueOnce(
        new Promise<ChatSummary[]>((resolve) => {
          answerFirstLoad = resolve;
        }),
      )
      .mockReturnValueOnce(new Promise(() => undefined));
    renderWithChats(chatHistory(load));
    await openMenu();
    fireEvent.click(screen.getByTestId('agent-chats'));
    const menu = await openMenu();

    // Act
    await act(async () => answerFirstLoad(earlierChats));

    // Assert
    expect(menu).toHaveTextContent('Loading your chats…');
  });

  it('ignores a failure from an earlier opening of the menu that arrives late', async () => {
    // Arrange
    let failFirstLoad: (error: Error) => void = () => undefined;
    const load = jest
      .fn()
      .mockReturnValueOnce(
        new Promise<ChatSummary[]>((_resolve, reject) => {
          failFirstLoad = reject;
        }),
      )
      .mockResolvedValueOnce(earlierChats);
    renderWithChats(chatHistory(load));
    await openMenu();
    fireEvent.click(screen.getByTestId('agent-chats'));
    const menu = await openMenu();

    // Act
    await act(async () => failFirstLoad(new Error('Request failed with status code 503')));

    // Assert
    expect(menu).not.toHaveTextContent("Couldn't load your chats.");
  });
});
