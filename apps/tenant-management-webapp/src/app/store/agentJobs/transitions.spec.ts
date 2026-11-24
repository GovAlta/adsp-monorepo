import { AgentJobView, JobListState, JobSummary } from './model';
import {
  finishedSincePoll,
  hasJustFinished,
  isSameCriteria,
  listWithJob,
  matchesCriteria,
  summaryWithJob,
} from './transitions';

const formBuild: AgentJobView = {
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
  user: { id: 'user-subbu', name: 'Subbu Mettu' },
  createdAt: '2026-11-23T21:12:00.000Z',
  expiresAt: '2026-12-07T21:12:00.000Z',
};

const invoiceRedesign: AgentJobView = {
  ...formBuild,
  id: 'job-invoice',
  agentId: 'pdfGenerationAgent',
  agentName: 'PDF template AI',
  title: 'Redesign the invoice header with our logo and a totals table',
  target: { type: 'pdf-template', id: 'invoice', name: 'invoice' },
  status: 'review',
  createdAt: '2026-11-22T23:58:00.000Z',
  finishedAt: '2026-11-23T09:05:00.000Z',
};

const counts = { queued: 2, running: 1, review: 1, done: 2, failed: 1, cancelled: 0 };

function summaryOf(latest: AgentJobView[]): JobSummary {
  return {
    enabled: true,
    counts,
    latest,
    emailOnFinish: false,
    quietHours: { start: '19:00', end: '07:00', now: false },
  };
}

function listOf(results: AgentJobView[], criteria = {}): JobListState {
  return { criteria, results, loaded: true };
}

describe('hasJustFinished', () => {
  it('is true for a request seen running that is now ready to review', () => {
    // Act
    const finished = hasJustFinished('running', { ...invoiceRedesign, status: 'review' }, false);

    // Assert
    expect(finished).toBe(true);
  });

  it('is false for a review the user applied', () => {
    // Arrange
    const applied: AgentJobView = { ...invoiceRedesign, status: 'done', result: { resolution: 'applied' } };

    // Act
    const finished = hasJustFinished('review', applied, false);

    // Assert
    expect(finished).toBe(false);
  });

  it('is false for a running request that was cancelled', () => {
    // Act
    const finished = hasJustFinished('running', { ...formBuild, status: 'cancelled' }, true);

    // Assert
    expect(finished).toBe(false);
  });

  it('is true for a pushed finish of a request not seen before', () => {
    // Act
    const finished = hasJustFinished(undefined, { ...formBuild, status: 'done' }, true);

    // Assert
    expect(finished).toBe(true);
  });

  it('is false for a loaded finish of a request not seen before, which may be old news', () => {
    // Act
    const finished = hasJustFinished(undefined, { ...formBuild, status: 'done' }, false);

    // Assert
    expect(finished).toBe(false);
  });
});

describe('finishedSincePoll', () => {
  const certificate: AgentJobView = {
    ...invoiceRedesign,
    id: 'job-certificate',
    status: 'failed',
    finishedAt: '2026-11-22T23:50:00.000Z',
  };

  it('finds nothing on the first poll', () => {
    // Act
    const finished = finishedSincePoll(undefined, summaryOf([invoiceRedesign]));

    // Assert
    expect(finished).toEqual([]);
  });

  it('finds a request newly listed that finished after everything listed before', () => {
    // Arrange
    const built: AgentJobView = { ...formBuild, status: 'done', finishedAt: '2026-11-23T21:58:00.000Z' };

    // Act
    const finished = finishedSincePoll(summaryOf([invoiceRedesign]), summaryOf([built, invoiceRedesign]));

    // Assert
    expect(finished).toEqual([built]);
  });

  it('ignores an older request that moved into the list when a newer one was deleted', () => {
    // Act
    const finished = finishedSincePoll(summaryOf([invoiceRedesign]), summaryOf([certificate]));

    // Assert
    expect(finished).toEqual([]);
  });

  it('ignores a request already listed', () => {
    // Act
    const finished = finishedSincePoll(summaryOf([invoiceRedesign]), summaryOf([invoiceRedesign]));

    // Assert
    expect(finished).toEqual([]);
  });
});

describe('summaryWithJob', () => {
  it('moves a finished request from the running count to the ready count', () => {
    // Act
    const summary = summaryWithJob(summaryOf([]), 'running', { ...formBuild, status: 'review' });

    // Assert
    expect(summary.counts).toEqual({ ...counts, running: 0, review: 2 });
  });

  it('leaves the counts to the next poll for a request not seen before', () => {
    // Act
    const summary = summaryWithJob(summaryOf([]), undefined, { ...formBuild, status: 'review' });

    // Assert
    expect(summary.counts).toEqual(counts);
  });

  it('lists a newly finished request first', () => {
    // Arrange
    const built: AgentJobView = { ...formBuild, status: 'done' };

    // Act
    const summary = summaryWithJob(summaryOf([invoiceRedesign]), 'running', built);

    // Assert
    expect(summary.latest.map(({ id }) => id)).toEqual([built.id, invoiceRedesign.id]);
  });

  it('keeps the five latest finished requests', () => {
    // Arrange
    const latest = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...invoiceRedesign, id: `job-${id}` }));

    // Act
    const summary = summaryWithJob(summaryOf(latest), 'running', { ...formBuild, status: 'done' });

    // Assert
    expect(summary.latest.map(({ id }) => id)).toEqual([formBuild.id, 'job-a', 'job-b', 'job-c', 'job-d']);
  });

  it('takes a request tried again off the finished list', () => {
    // Act
    const summary = summaryWithJob(summaryOf([invoiceRedesign]), 'review', { ...invoiceRedesign, status: 'queued' });

    // Assert
    expect(summary.latest).toEqual([]);
  });

  it('updates a listed request in place', () => {
    // Arrange
    const applied: AgentJobView = { ...invoiceRedesign, status: 'done', result: { resolution: 'applied' } };

    // Act
    const summary = summaryWithJob(summaryOf([formBuild, invoiceRedesign]), 'review', applied);

    // Assert
    expect(summary.latest).toEqual([formBuild, applied]);
  });
});

describe('listWithJob', () => {
  it('updates a listed request', () => {
    // Arrange
    const progressed: AgentJobView = {
      ...formBuild,
      progress: { message: 'Page 5 of 12', updatedAt: formBuild.createdAt },
    };

    // Act
    const list = listWithJob(listOf([formBuild, invoiceRedesign]), progressed);

    // Assert
    expect(list.results).toEqual([progressed, invoiceRedesign]);
  });

  it('adds a new request that the filters show on top', () => {
    // Arrange
    const farmGrant: AgentJobView = {
      ...formBuild,
      id: 'job-farm-grant',
      status: 'queued',
      createdAt: '2026-11-23T21:30:00.000Z',
    };

    // Act
    const list = listWithJob(listOf([formBuild], { status: ['queued'] }), farmGrant);

    // Assert
    expect(list.results).toEqual([farmGrant, formBuild]);
  });

  it("leaves out a new request the filters don't show", () => {
    // Arrange
    const farmGrant: AgentJobView = {
      ...formBuild,
      id: 'job-farm-grant',
      status: 'queued',
      createdAt: '2026-11-23T21:30:00.000Z',
    };

    // Act
    const list = listWithJob(listOf([formBuild], { status: ['review'] }), farmGrant);

    // Assert
    expect(list.results).toEqual([formBuild]);
  });

  it('leaves out an older request on a page not loaded', () => {
    // Act
    const list = listWithJob(listOf([formBuild]), { ...invoiceRedesign, status: 'done' });

    // Assert
    expect(list.results).toEqual([formBuild]);
  });
});

describe('matchesCriteria', () => {
  it.each([
    [{}, true],
    [{ status: ['queued', 'running'] }, true],
    [{ status: ['failed', 'cancelled'] }, false],
    [{ agentId: 'formGenerationAgent' }, true],
    [{ agentId: 'pdfGenerationAgent' }, false],
    [{ targetId: 'farm-grant' }, false],
  ])('matches %j: %s', (criteria, expected) => {
    // Act
    const matches = matchesCriteria(criteria as never, formBuild);

    // Assert
    expect(matches).toBe(expected);
  });
});

describe('isSameCriteria', () => {
  it('treats the same filters on another page as the same', () => {
    // Act
    const same = isSameCriteria({ status: ['review'], top: 20 }, { status: ['review'], after: 'cursor-2' });

    // Assert
    expect(same).toBe(true);
  });

  it('treats everyone in the tenant as different from the user alone', () => {
    // Act
    const same = isSameCriteria({ scope: 'mine' }, { scope: 'tenant' });

    // Assert
    expect(same).toBe(false);
  });
});
