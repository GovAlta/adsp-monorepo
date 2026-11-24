import { QueuedRequest, QueuedRequestStep, RequestSize } from '../types/agent';
import {
  describeChatDate,
  describeFinishedRequest,
  describeSoonStart,
  describeStarted,
  formatClockTime,
  isQueuedRequestSize,
  progressPercent,
  summarizeSteps,
} from './queuedRequestText';

// Dates are built from local parts so the expected clock times hold in any time zone.
const localTime = (hours: number, minutes: number, day = 23) => new Date(2026, 10, day, hours, minutes);

const waitingBuild: QueuedRequest = { id: 'job-form-build-1', status: 'queued', timing: 'soon' };

describe('formatClockTime', () => {
  test.each([
    ['00:00', 0, 0, '12:00 AM'],
    ['09:05', 9, 5, '9:05 AM'],
    ['11:59', 11, 59, '11:59 AM'],
    ['12:00', 12, 0, '12:00 PM'],
    ['15:40', 15, 40, '3:40 PM'],
    ['23:59', 23, 59, '11:59 PM'],
  ])('reads %s as %s', (_clock, hours, minutes, expected) => {
    // Act
    const text = formatClockTime(localTime(hours, minutes));

    // Assert
    expect(text).toBe(expected);
  });
});

describe('describeChatDate', () => {
  const now = localTime(15, 30);

  it('says "Today" with the time for a chat changed today', () => {
    // Arrange
    const updatedAt = localTime(2, 5).toISOString();

    // Act
    const text = describeChatDate(updatedAt, now);

    // Assert
    expect(text).toBe('Today 2:05 AM');
  });

  it('says "Yesterday" with the time for a chat changed yesterday', () => {
    // Arrange
    const updatedAt = localTime(15, 22, 22).toISOString();

    // Act
    const text = describeChatDate(updatedAt, now);

    // Assert
    expect(text).toBe('Yesterday 3:22 PM');
  });

  it('gives the month and day for an older chat', () => {
    // Arrange
    const updatedAt = localTime(9, 0, 20).toISOString();

    // Act
    const text = describeChatDate(updatedAt, now);

    // Assert
    expect(text).toBe('Nov 20');
  });

  test.each(['', 'not-a-date'])('says nothing for the unreadable date "%s"', (updatedAt) => {
    // Act
    const text = describeChatDate(updatedAt, now);

    // Assert
    expect(text).toBe('');
  });

  it('compares with the current date when none is given', () => {
    // Arrange
    const updatedAt = new Date().toISOString();

    // Act
    const text = describeChatDate(updatedAt);

    // Assert
    expect(text).toMatch(/^Today \d{1,2}:\d{2} (AM|PM)$/);
  });
});

describe('isQueuedRequestSize', () => {
  test.each<{ description: string; size: RequestSize | undefined; expected: boolean }>([
    { description: 'a big request that can be queued', size: { size: 'big', queueable: true }, expected: true },
    {
      description: 'a big request for an agent that never queues',
      size: { size: 'big', queueable: false },
      expected: false,
    },
    { description: 'a small request', size: { size: 'small', queueable: true }, expected: false },
    { description: 'a message with no size yet', size: undefined, expected: false },
  ])('is $expected for $description', ({ size, expected }) => {
    // Act
    const queued = isQueuedRequestSize(size);

    // Assert
    expect(queued).toBe(expected);
  });
});

describe('describeSoonStart', () => {
  it('says about when the request likely starts', () => {
    // Arrange
    const job = { ...waitingBuild, estimatedStart: localTime(15, 40).toISOString(), position: 2 };

    // Act
    const text = describeSoonStart(job);

    // Assert
    expect(text).toBe('Likely starts around 3:40 PM');
  });

  it('gives the place in line when there is no start estimate', () => {
    // Arrange
    const job = { ...waitingBuild, position: 2 };

    // Act
    const text = describeSoonStart(job);

    // Assert
    expect(text).toBe('#2 in line');
  });

  it('gives the place in line when the start estimate cannot be read', () => {
    // Arrange
    const job = { ...waitingBuild, estimatedStart: 'soon-ish', position: 3 };

    // Act
    const text = describeSoonStart(job);

    // Assert
    expect(text).toBe('#3 in line');
  });

  it('says nothing without a start estimate or a place in line', () => {
    // Act
    const text = describeSoonStart(waitingBuild);

    // Assert
    expect(text).toBeUndefined();
  });
});

describe('describeFinishedRequest', () => {
  test.each<[QueuedRequest['status'], string]>([
    ['review', 'Ready to review'],
    ['done', 'Done'],
    ['cancelled', 'Cancelled'],
    ['failed', "Didn't finish"],
  ])('describes a %s request as "%s"', (status, expected) => {
    // Act
    const text = describeFinishedRequest({ ...waitingBuild, status });

    // Assert
    expect(text).toBe(expected);
  });

  test.each<QueuedRequest['status']>(['queued', 'running'])('says nothing about a %s request', (status) => {
    // Act
    const text = describeFinishedRequest({ ...waitingBuild, status });

    // Assert
    expect(text).toBe('');
  });

  it('says why a failed request did not finish', () => {
    // Arrange
    const job: QueuedRequest = { ...waitingBuild, status: 'failed', error: 'The AI service stayed busy all night.' };

    // Act
    const text = describeFinishedRequest(job);

    // Assert
    expect(text).toBe("Didn't finish: The AI service stayed busy all night.");
  });
});

describe('describeStarted', () => {
  it('says when a running request started', () => {
    // Arrange
    const job: QueuedRequest = { ...waitingBuild, status: 'running', startedAt: localTime(15, 41).toISOString() };

    // Act
    const text = describeStarted(job);

    // Assert
    expect(text).toBe('Started 3:41 PM');
  });

  test.each([undefined, 'not-a-date'])('says nothing when the start time is %p', (startedAt) => {
    // Act
    const text = describeStarted({ ...waitingBuild, status: 'running', startedAt });

    // Assert
    expect(text).toBeUndefined();
  });
});

describe('summarizeSteps', () => {
  const step = (index: number, status: QueuedRequestStep['status']): QueuedRequestStep => ({
    index,
    label: `Page ${index} — Applicant details`,
    status,
  });
  const twelvePageBuild = [
    step(1, 'saved'),
    step(2, 'saved'),
    step(3, 'failed'),
    step(4, 'running'),
    step(5, 'pending'),
    step(6, 'pending'),
    step(7, 'pending'),
    step(8, 'pending'),
    step(9, 'pending'),
    step(10, 'pending'),
    step(11, 'pending'),
    step(12, 'pending'),
  ];

  it('lists every step reached so far and the next two', () => {
    // Act
    const { shown } = summarizeSteps(twelvePageBuild);

    // Assert
    expect(shown.map(({ index }) => index)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('counts the steps still to come beyond the next two', () => {
    // Act
    const { more } = summarizeSteps(twelvePageBuild);

    // Assert
    expect(more).toBe(6);
  });

  it('lists the reached steps before the pending ones whatever order they arrive in', () => {
    // Arrange
    const steps = [step(2, 'pending'), step(1, 'running')];

    // Act
    const { shown } = summarizeSteps(steps);

    // Assert
    expect(shown.map(({ index }) => index)).toEqual([1, 2]);
  });

  it('counts no more steps when at most two are still to come', () => {
    // Arrange
    const steps = [step(1, 'saved'), step(2, 'running'), step(3, 'pending'), step(4, 'pending')];

    // Act
    const { more } = summarizeSteps(steps);

    // Assert
    expect(more).toBe(0);
  });

  it('lists nothing for a request without steps', () => {
    // Act
    const summary = summarizeSteps([]);

    // Assert
    expect(summary).toEqual({ shown: [], more: 0 });
  });
});

describe('progressPercent', () => {
  const running: QueuedRequest = { ...waitingBuild, status: 'running' };

  test.each([
    [5, 12, 42],
    [0, 12, 0],
    [12, 12, 100],
    [2, 3, 67],
  ])('is %i of %i pages saved → %i%%', (saved, total, expected) => {
    // Act
    const percent = progressPercent({ ...running, progress: { saved, total } });

    // Assert
    expect(percent).toBe(expected);
  });

  it('never goes past 100%', () => {
    // Act
    const percent = progressPercent({ ...running, progress: { saved: 14, total: 12 } });

    // Assert
    expect(percent).toBe(100);
  });

  it('counts nothing saved when the saved count is missing', () => {
    // Act
    const percent = progressPercent({ ...running, progress: { total: 12 } });

    // Assert
    expect(percent).toBe(0);
  });

  test.each<[string, QueuedRequest['progress']]>([
    ['no progress', undefined],
    ['no total', { message: 'Waiting for spare room on the AI service' }],
    ['a total of zero', { saved: 0, total: 0 }],
  ])('is unknown with %s', (_case, progress) => {
    // Act
    const percent = progressPercent({ ...running, progress });

    // Assert
    expect(percent).toBeUndefined();
  });
});
