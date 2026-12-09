import axios from 'axios';
import {
  approvedSelector,
  checkApprovedMetrics,
  createPrometheusParser,
  findSelectors,
  InvalidQueryError,
  PromqlNode,
} from './promql';

jest.mock('axios');
const axiosMock = axios as jest.Mocked<typeof axios>;

// What Prometheus 3.16 in dev returned from /api/v1/parse_query for:
// sum by (adsp_tenant_id) (rate(adsp_event_events_issued_total{event_type="x"}[5m])) / on() group_left
//   count({__name__=~"adsp_.*"})
const DEV_TREE: PromqlNode = {
  bool: false,
  lhs: {
    expr: {
      args: [
        {
          anchored: false,
          matchers: [
            { name: 'event_type', type: '=', value: 'x' },
            { name: '__name__', type: '=', value: 'adsp_event_events_issued_total' },
          ],
          name: 'adsp_event_events_issued_total',
          offset: 0,
          range: 300000,
          type: 'matrixSelector',
        },
      ],
      func: { argTypes: ['matrix'], name: 'rate', returnType: 'vector', variadic: 0 },
      type: 'call',
    },
    grouping: ['adsp_tenant_id'],
    op: 'sum',
    param: null,
    type: 'aggregation',
    without: false,
  },
  matching: { card: 'many-to-one', include: [], labels: [], on: true },
  op: '/',
  rhs: {
    expr: { matchers: [{ name: '__name__', type: '=~', value: 'adsp_.*' }], name: '', type: 'vectorSelector' },
    grouping: [],
    op: 'count',
    type: 'aggregation',
  },
  type: 'binaryExpr',
};

const selector = (...matchers: { name: string; type: string; value: string }[]): PromqlNode => ({
  type: 'vectorSelector',
  matchers,
});
const named = (value: string, ...others: { name: string; type: string; value: string }[]) =>
  selector({ name: '__name__', type: '=', value }, ...others);

describe('promql', () => {
  const approved = new Set(['adsp_event_events_issued_total', 'adsp_form_submissions_total']);

  it('finds every selector in a parsed query', () => {
    expect(findSelectors(DEV_TREE).map(({ type }) => type)).toEqual(['matrixSelector', 'vectorSelector']);
  });

  it('refuses a query that matches metric names by pattern anywhere in it', () => {
    expect(checkApprovedMetrics(DEV_TREE, approved)).toMatch(/name the metric exactly/);
  });

  it('allows a query on approved metrics only', () => {
    const tree = { type: 'binaryExpr', lhs: DEV_TREE.lhs, rhs: named('adsp_form_submissions_total'), op: '+' };

    expect(checkApprovedMetrics(tree, approved)).toBeUndefined();
  });

  it('refuses a metric that is not approved', () => {
    expect(checkApprovedMetrics(named('http_server_request_count_total'), approved)).toBe(
      "Metric http_server_request_count_total isn't available to tenants.",
    );
  });

  it.each([
    ['no metric name', selector({ name: 'adsp_tenant_id', type: '=', value: 'a1' })],
    ['a second name matcher', named('adsp_form_submissions_total', { name: '__name__', type: '!=', value: 'x' })],
    ['a negative name matcher', selector({ name: '__name__', type: '!~', value: 'http_.*' })],
  ])('refuses a selector with %s', (_case, tree) => {
    expect(checkApprovedMetrics(tree, approved)).toMatch(/name the metric exactly/);
  });

  it('finds selectors inside subqueries and function arguments', () => {
    const tree = {
      type: 'call',
      func: { name: 'max_over_time' },
      args: [{ type: 'subquery', expr: { type: 'call', args: [named('http_server_request_count_total')] } }],
    };

    expect(checkApprovedMetrics(tree, approved)).toMatch(/http_server_request_count_total/);
  });

  it('allows a query without selectors', () => {
    expect(checkApprovedMetrics({ type: 'numberLiteral', val: '1' }, approved)).toBeUndefined();
  });

  it('builds a selector for exactly the approved metrics', () => {
    expect(approvedSelector(approved)).toBe('{__name__=~"adsp_event_events_issued_total|adsp_form_submissions_total"}');
  });

  describe('createPrometheusParser', () => {
    const parse = createPrometheusParser('http://prometheus:9090');

    it("parses with Prometheus's parse_query", async () => {
      axiosMock.post.mockResolvedValueOnce({ status: 200, data: { status: 'success', data: DEV_TREE } });

      expect(await parse('sum(x)')).toBe(DEV_TREE);
      expect(axiosMock.post.mock.calls[0][0]).toBe('http://prometheus:9090/api/v1/parse_query');
      expect(Object.fromEntries(axiosMock.post.mock.calls[0][1] as URLSearchParams)).toEqual({ query: 'sum(x)' });
    });

    it('reports a query Prometheus cannot parse', async () => {
      axiosMock.post.mockResolvedValueOnce({
        status: 400,
        data: { status: 'error', errorType: 'bad_data', error: 'parse error: unexpected end of input inside braces' },
      });

      await expect(parse('up{')).rejects.toThrow(InvalidQueryError);
    });
  });
});
