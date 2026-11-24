import { AgentJobView } from '@store/agentJobs/model';
import {
  countsLabel,
  finishedHeadline,
  finishedNoticeMessage,
  formatQuietTime,
  formatShortTokens,
  formatWhen,
  progressPercent,
  resolvedByLabel,
  resultSubject,
  runTimeLabel,
  statusDetail,
  statusLabel,
  targetEditorPath,
  tokensLabel,
} from './labels';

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
  createdAt: '2026-11-23T15:12:00.000Z',
  startedAt: '2026-11-23T15:41:00.000Z',
  expiresAt: '2026-12-07T15:12:00.000Z',
};

const invoiceTemplate: AgentJobView['target'] = { type: 'pdf-template', id: 'invoice', name: 'invoice' };

describe('statusLabel', () => {
  it.each([
    ['waiting for tonight', { status: 'queued', timing: 'tonight', position: 1 }, 'Waiting · tonight'],
    ['next in line', { status: 'queued', timing: 'soon', position: 1 }, 'Waiting · next in line'],
    ['waiting behind others', { status: 'queued', timing: 'soon', position: 3 }, 'Waiting'],
    ['applied', { status: 'done', timing: 'soon', result: { resolution: 'applied' } }, 'Done · applied'],
    ['finished without a review', { status: 'done', timing: 'soon' }, 'Done'],
  ])('labels a request %s', (_case, job, expected) => {
    // Act
    const label = statusLabel(job as never);

    // Assert
    expect(label).toBe(expected);
  });
});

describe('finishedHeadline', () => {
  it.each([
    ['a built form', { status: 'done', target: formBuild.target }, 'Your form is built'],
    ['a template ready to review', { status: 'review', target: invoiceTemplate }, 'Ready to review'],
    ["a request that didn't finish", { status: 'failed', target: formBuild.target }, "Didn't finish"],
  ])('announces %s', (_case, job, expected) => {
    // Act
    const headline = finishedHeadline(job as never);

    // Assert
    expect(headline).toBe(expected);
  });
});

describe('resultSubject', () => {
  it('names a template with its kind', () => {
    // Act
    const subject = resultSubject({ ...formBuild, target: invoiceTemplate });

    // Assert
    expect(subject).toBe('invoice PDF template');
  });

  it('falls back to the request title when the target has no name', () => {
    // Act
    const subject = resultSubject({ ...formBuild, target: { type: 'form', id: 'income-support' } });

    // Assert
    expect(subject).toBe('Build form from Income-Support-Application.docx');
  });
});

describe('finishedNoticeMessage', () => {
  it('reads as one plain sentence', () => {
    // Act
    const message = finishedNoticeMessage({ ...formBuild, status: 'done' });

    // Assert
    expect(message).toBe('Your form is built — Income Support Application');
  });

  it('escapes names, since the notification banner renders HTML', () => {
    // Arrange
    const job = {
      ...formBuild,
      status: 'done' as const,
      target: { ...formBuild.target, name: '<img src=x onerror=alert(1)>' },
    };

    // Act
    const message = finishedNoticeMessage(job);

    // Assert
    expect(message).toBe('Your form is built — &lt;img src=x onerror=alert(1)&gt;');
  });
});

describe('tokensLabel', () => {
  it.each([
    ['an estimate while waiting', 'queued', '~180,000 est.'],
    ['the tokens so far while running', 'running', '104,000 so far'],
    ['the tokens used once finished', 'review', '104,000'],
  ])('shows %s', (_case, status, expected) => {
    // Act
    const label = tokensLabel({ ...formBuild, status: status as AgentJobView['status'] });

    // Assert
    expect(label).toBe(expected);
  });
});

describe('tokensLabel with a unit', () => {
  it('puts the unit after the number', () => {
    // Act
    const label = tokensLabel({ ...formBuild, status: 'queued' }, ' AI tokens');

    // Assert
    expect(label).toBe('~180,000 AI tokens est.');
  });
});

describe('formatQuietTime', () => {
  it.each([
    ['19:00', '7:00 PM'],
    ['07:30', '7:30 AM'],
    ['00:00', '12:00 AM'],
    ['12:15', '12:15 PM'],
  ])('shows %s as %s', (value, expected) => {
    // Act
    const time = formatQuietTime(value);

    // Assert
    expect(time).toBe(expected);
  });
});

describe('formatWhen', () => {
  const now = new Date('2026-11-23T22:00:00.000Z');

  it.each([
    ['today', '2026-11-23T15:12:00.000Z', 'Today 3:12 PM'],
    ['yesterday', '2026-11-22T16:58:00.000Z', 'Yesterday 4:58 PM'],
    ['earlier', '2026-11-21T10:00:00.000Z', 'Nov 21'],
  ])('shows a time %s relative to now', (_case, value, expected) => {
    // Act
    const when = formatWhen(value, now);

    // Assert
    expect(when).toBe(expected);
  });
});

describe('targetEditorPath', () => {
  it.each([
    ['form', formBuild.target, '/admin/services/form/edit/income-support'],
    ['PDF template', invoiceTemplate, '/admin/services/pdf/edit/invoice'],
    [
      'email template, opening its event on the notification type page',
      { type: 'notification-template', id: 'application-status:form-service:form-submitted' },
      '/admin/services/notification/types/application-status?template=application-status%3Aform-service%3Aform-submitted',
    ],
  ])('opens a %s', (_case, target, expected) => {
    // Act
    const path = targetEditorPath(target as AgentJobView['target']);

    // Assert
    expect(path).toBe(expected);
  });
});

describe('resolvedByLabel', () => {
  it.each([
    ['the user', { id: 'user-1', name: 'Jane Smith' }, ' by you'],
    ['someone else', { id: 'admin-1', name: 'Pat Admin' }, ' by Pat Admin'],
    ['nobody recorded', undefined, ''],
  ])('names who resolved it when it was %s', (_case, resolvedBy, expected) => {
    // Act
    const label = resolvedByLabel(resolvedBy, 'user-1');

    // Assert
    expect(label).toBe(expected);
  });
});

describe('countsLabel', () => {
  it('counts running and ready requests', () => {
    // Act
    const label = countsLabel({ queued: 2, running: 1, review: 2 });

    // Assert
    expect(label).toBe('1 running · 2 ready');
  });

  it('is empty when nothing is running or ready', () => {
    // Act
    const label = countsLabel({ queued: 2, running: 0, review: 0 });

    // Assert
    expect(label).toBe('');
  });
});

describe('statusDetail', () => {
  it('says when a request waiting for tonight starts', () => {
    // Act
    const detail = statusDetail({ ...formBuild, status: 'queued', timing: 'tonight' }, '19:00');

    // Assert
    expect(detail).toBe('Starts after 7:00 PM');
  });

  it('says when a waiting request likely starts', () => {
    // Act
    const detail = statusDetail({ ...formBuild, status: 'queued', estimatedStart: '2026-11-23T16:05:00.000Z' });

    // Assert
    expect(detail).toBe('Likely starts around 4:05 PM');
  });

  it("shows a running request's progress", () => {
    // Act
    const detail = statusDetail({
      ...formBuild,
      progress: { message: 'Page 5 of 12 — Dependants', updatedAt: formBuild.startedAt },
    });

    // Assert
    expect(detail).toBe('Page 5 of 12 — Dependants');
  });

  it("gives the reason a request didn't finish", () => {
    // Act
    const detail = statusDetail({
      ...formBuild,
      status: 'failed',
      error: 'Someone changed the template while this was waiting.',
    });

    // Assert
    expect(detail).toBe('Someone changed the template while this was waiting.');
  });
});

describe('progressPercent', () => {
  it('is the share of pages saved', () => {
    // Act
    const percent = progressPercent({
      ...formBuild,
      progress: { total: 12, saved: 5, updatedAt: formBuild.startedAt },
    });

    // Assert
    expect(percent).toBe(42);
  });

  it("is unknown when the agent doesn't report a total", () => {
    // Act
    const percent = progressPercent({ ...formBuild, progress: { message: 'Reading', updatedAt: formBuild.startedAt } });

    // Assert
    expect(percent).toBeUndefined();
  });
});

describe('runTimeLabel', () => {
  it.each([
    ['when it was sent, while waiting', { startedAt: undefined }, /^sent /],
    ['since when it runs', {}, 'running since 3:41 PM'],
    ['when it ran', { finishedAt: '2026-11-23T15:58:00.000Z' }, 'ran 3:41 PM – 3:58 PM'],
  ])('shows %s', (_case, changes, expected) => {
    // Act
    const label = runTimeLabel({ ...formBuild, ...changes });

    // Assert
    expect(label).toMatch(expected);
  });
});

describe('formatShortTokens', () => {
  it.each([
    [260000, '260k'],
    [22400, '22k'],
    [900, '900'],
  ])('shows %d tokens as %s', (tokens, expected) => {
    // Act
    const label = formatShortTokens(tokens);

    // Assert
    expect(label).toBe(expected);
  });
});
