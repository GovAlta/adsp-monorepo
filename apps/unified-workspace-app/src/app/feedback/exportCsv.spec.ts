import { buildFeedbackCsv, csvCell, EXPORT_COLUMNS, feedbackFileName, feedbackId, siteDomain } from './exportCsv';
import type { FeedbackRow } from './types';

const row: FeedbackRow = {
  id: ':0',
  tenantId: 'urn:t1',
  occurredAt: '2026-12-15T10:00:00.000Z',
  site: 'https://a.example',
  view: '/apply',
  rating: 'good',
  ratingValue: 4,
  comment: 'Clear form',
  technicalIssue: '',
};

beforeAll(() => {
  const { webcrypto } = jest.requireActual('crypto');
  const { TextEncoder: NodeTextEncoder } = jest.requireActual('util');
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  Object.defineProperty(globalThis, 'TextEncoder', { value: NodeTextEncoder, configurable: true });
});

const parse = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n');

describe('csvCell', () => {
  it.each(['=SUM(A1)', '+1', '-1', '@cmd', '\tx', '\rx'])('prefixes %j so a spreadsheet reads it as text', (value) => {
    expect(csvCell(value).replace(/^"|"$/g, '')).toMatch(/^'/);
  });

  it('leaves ordinary text alone', () => {
    expect(csvCell('Clear form')).toBe('Clear form');
  });

  it('quotes a value with a comma, quote or line break and doubles its quotes', () => {
    expect(csvCell('a, "b"')).toBe('"a, ""b"""');
    expect(csvCell('line 1\nline 2')).toBe('"line 1\nline 2"');
  });
});

describe('siteDomain', () => {
  it('keeps the host of a site, not its scheme or path', () => {
    expect(siteDomain('https://a.example/feedback')).toBe('a.example');
  });

  it('keeps a site that is not a URL as it is', () => {
    expect(siteDomain('a.example')).toBe('a.example');
  });
});

describe('feedbackId', () => {
  it('is the same for the same submission and differs when any part of it does', async () => {
    const id = await feedbackId(row);

    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(await feedbackId({ ...row, id: ':9' })).toBe(id);
    expect(await feedbackId({ ...row, comment: 'Other' })).not.toBe(id);
    expect(await feedbackId({ ...row, tenantId: 'urn:t2' })).not.toBe(id);
  });
});

describe('buildFeedbackCsv', () => {
  it('writes the ticket columns, then technical issue, after a byte order mark', async () => {
    const { csv } = await buildFeedbackCsv([row], 'Alpha');

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(parse(csv)[0]).toBe(EXPORT_COLUMNS.join(','));
    expect(EXPORT_COLUMNS).toEqual([
      'Feedback ID',
      'Tenant',
      'Site / Domain',
      'Submission Date',
      'Rating',
      'Category',
      'Comments',
      'Source URL',
      'Technical Issue',
    ]);
  });

  it('writes one line per submission with the domain, the rating label, an empty category and the source URL', async () => {
    const { csv, rowCount } = await buildFeedbackCsv([{ ...row, technicalIssue: 'Upload froze' }], 'Alpha');

    const [, line] = parse(csv);
    expect(rowCount).toBe(1);
    expect(line.slice(33)).toBe(
      'Alpha,a.example,2026-12-15T10:00:00.000Z,good,,Clear form,https://a.example/apply,Upload froze',
    );
  });

  it('leaves the comment, source URL and technical issue empty when a submission has none', async () => {
    const { csv } = await buildFeedbackCsv([{ ...row, comment: '', site: '', view: '' }], 'Alpha');

    expect(parse(csv)[1].slice(33)).toBe('Alpha,,2026-12-15T10:00:00.000Z,good,,,,');
  });

  it('neutralizes formulas in comments and quotes values that need it', async () => {
    const { csv } = await buildFeedbackCsv([{ ...row, comment: '=HYPERLINK("x")' }], 'Alpha');

    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('writes a submission once however many times it was read, newest first', async () => {
    const older = { ...row, occurredAt: '2026-12-14T10:00:00.000Z', comment: 'Older' };
    const newer = { ...row, occurredAt: '2026-12-16T10:00:00.000Z', comment: 'Newer' };

    const { csv, rowCount } = await buildFeedbackCsv([older, row, newer, row, older], 'Alpha');

    expect(rowCount).toBe(3);
    expect(
      parse(csv)
        .slice(1, 4)
        .map((line) => line.split(',')[6]),
    ).toEqual(['Newer', 'Clear form', 'Older']);
  });
});

describe('feedbackFileName', () => {
  it('names the file by tenant and the dates it covers', () => {
    expect(feedbackFileName('Alpha Tenant (Dev)', '2026-12-09T00:00:00.000Z', '2026-12-16T23:59:59.999Z')).toBe(
      'feedback-alpha-tenant-dev-2026-12-09-to-2026-12-16.csv',
    );
  });
});
