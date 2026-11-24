import type { ThreadMessage } from '../agentJobs/model';
import { toChatMessages } from './threadHistory';

const THREAD_ID = 'thread-form-build-1';

function savedMessage(overrides: Partial<ThreadMessage>): ThreadMessage {
  return {
    id: 'message-1',
    role: 'user',
    createdAt: '2026-11-23T21:05:00.000Z',
    text: '',
    files: [],
    toolCalls: [],
    ...overrides,
  };
}

const question = savedMessage({
  id: 'question-1',
  role: 'user',
  text: 'Build a benefits application form from the attached guide.',
});
const answer = savedMessage({
  id: 'answer-1',
  role: 'agent',
  text: 'The form has 12 pages and is ready in the editor.',
  toolCalls: [
    {
      toolCallId: 'call-1',
      toolName: 'increment-form-schema',
      args: { incrementIndex: 1 },
      result: { success: true },
    },
  ],
});

describe('toChatMessages', () => {
  it('keeps the saved messages in order', () => {
    // Act
    const messages = toChatMessages(THREAD_ID, [question, answer]);

    // Assert
    expect(messages.map(({ id }) => id)).toEqual(['question-1', 'answer-1']);
  });

  it('shows a user message with its text', () => {
    // Act
    const [message] = toChatMessages(THREAD_ID, [question]);

    // Assert
    expect(message).toEqual({
      id: 'question-1',
      threadId: THREAD_ID,
      from: 'user',
      content: [{ type: 'text', text: 'Build a benefits application form from the attached guide.' }],
    });
  });

  it('lists the names of the files a user sent above the text', () => {
    // Arrange
    const withFiles = savedMessage({
      ...question,
      files: [{ filename: 'benefits-guide.pdf' }, { filename: 'eligibility.docx' }],
    });

    // Act
    const [message] = toChatMessages(THREAD_ID, [withFiles]);

    // Assert
    expect(message.content).toEqual([
      { type: 'text', text: '📎 benefits-guide.pdf · 📎 eligibility.docx' },
      { type: 'text', text: 'Build a benefits application form from the attached guide.' },
    ]);
  });

  it('shows only the file names of a user message without text', () => {
    // Arrange
    const filesOnly = savedMessage({ ...question, text: '', files: [{ filename: 'benefits-guide.pdf' }] });

    // Act
    const [message] = toChatMessages(THREAD_ID, [filesOnly]);

    // Assert
    expect(message.content).toEqual([{ type: 'text', text: '📎 benefits-guide.pdf' }]);
  });

  it('shows a user message saved without its file list', () => {
    // Arrange
    const noFileList = { ...question, files: undefined } as unknown as ThreadMessage;

    // Act
    const [message] = toChatMessages(THREAD_ID, [noFileList]);

    // Assert
    expect(message.content).toEqual([
      { type: 'text', text: 'Build a benefits application form from the attached guide.' },
    ]);
  });

  it('shows an agent reply as finished, with its text and tool calls', () => {
    // Act
    const [, message] = toChatMessages(THREAD_ID, [question, answer]);

    // Assert
    expect(message).toEqual({
      id: 'answer-1',
      threadId: THREAD_ID,
      from: 'agent',
      content: 'The form has 12 pages and is ready in the editor.',
      streaming: false,
      toolCalls: [
        {
          toolCallId: 'call-1',
          toolName: 'increment-form-schema',
          args: { incrementIndex: 1 },
          result: { success: true },
          error: undefined,
        },
      ],
    });
  });

  it('keeps a tool call that ended with an error', () => {
    // Arrange
    const failedCall = {
      toolCallId: 'call-2',
      toolName: 'increment-form-schema',
      args: { incrementIndex: 2 },
      error: { message: 'Schema is not valid.' },
    };
    const reply = savedMessage({ ...answer, toolCalls: [failedCall] });

    // Act
    const [message] = toChatMessages(THREAD_ID, [reply]);

    // Assert
    expect(message).toMatchObject({ toolCalls: [{ toolCallId: 'call-2', error: { message: 'Schema is not valid.' } }] });
  });

  it('leaves out a saved tool call that has neither result nor error, so it does not look still running', () => {
    // Arrange
    const unfinishedCall = { toolCallId: 'call-3', toolName: 'increment-form-schema', args: { incrementIndex: 3 } };
    const reply = savedMessage({ ...answer, toolCalls: [...answer.toolCalls, unfinishedCall] });

    // Act
    const [message] = toChatMessages(THREAD_ID, [reply]);

    // Assert
    expect(message).toMatchObject({ toolCalls: [{ toolCallId: 'call-1' }] });
  });

  test.each([
    ['a string', '{"incrementIndex":1}'],
    ['a list', [1, 2]],
    ['null', null],
  ])('gives tool call args saved as %s an empty object', (_case, args) => {
    // Arrange
    const reply = savedMessage({
      ...answer,
      toolCalls: [{ toolCallId: 'call-1', toolName: 'increment-form-schema', args, result: { success: true } }],
    });

    // Act
    const [message] = toChatMessages(THREAD_ID, [reply]);

    // Assert
    expect(message).toMatchObject({ toolCalls: [{ args: {} }] });
  });

  it('shows an agent reply saved without text or tool calls as empty', () => {
    // Arrange
    const bare = { id: 'answer-2', role: 'agent', createdAt: '2026-11-23T21:06:00.000Z' } as ThreadMessage;

    // Act
    const [message] = toChatMessages(THREAD_ID, [bare]);

    // Assert
    expect(message).toMatchObject({ content: '', toolCalls: [] });
  });

  it('shows nothing for a chat without saved messages', () => {
    // Act
    const messages = toChatMessages(THREAD_ID, []);

    // Assert
    expect(messages).toEqual([]);
  });
});
