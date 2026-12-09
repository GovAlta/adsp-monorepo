import axios from 'axios';

// A node of the syntax tree Prometheus returns from /api/v1/parse_query.
export interface PromqlNode {
  type?: string;
  matchers?: { name: string; type: string; value: string }[];
  [key: string]: unknown;
}

export type QueryParser = (query: string) => Promise<PromqlNode>;

// The query isn't valid PromQL, as Prometheus reports it.
export class InvalidQueryError extends Error {}

/**
 * Parses queries with Prometheus's own parser, so the filter checks exactly what Prometheus will run. Parsing reads no
 * data.
 */
export function createPrometheusParser(prometheusUrl: string): QueryParser {
  const url = new URL('/api/v1/parse_query', prometheusUrl).href;
  return async (query) => {
    const response = await axios.post(url, new URLSearchParams({ query }), {
      timeout: 5000,
      validateStatus: (status) => status === 200 || status === 400,
    });
    if (response.status === 400) {
      throw new InvalidQueryError(response.data?.error ?? 'Invalid query.');
    }
    return response.data.data;
  };
}

const SELECTOR_TYPES = ['vectorSelector', 'matrixSelector'];

// Every vector and range selector in the tree, wherever it is: in functions, aggregations, binary expressions, subqueries.
export function findSelectors(node: unknown, found: PromqlNode[] = []): PromqlNode[] {
  if (Array.isArray(node)) {
    node.forEach((child) => findSelectors(child, found));
  } else if (node && typeof node === 'object') {
    const value = node as PromqlNode;
    if (SELECTOR_TYPES.includes(value.type)) {
      found.push(value);
    } else {
      Object.values(value).forEach((child) => findSelectors(child, found));
    }
  }
  return found;
}

/**
 * Why the query isn't allowed, or undefined when it is: each selector must name one approved metric exactly. Selectors
 * without a metric name, or that match names by pattern (`{__name__=~"..."}`), are refused.
 */
export function checkApprovedMetrics(tree: PromqlNode, approved: Set<string>): string | undefined {
  for (const selector of findSelectors(tree)) {
    const nameMatchers = (selector.matchers ?? []).filter(({ name }) => name === '__name__');
    const exact = nameMatchers.find(({ type }) => type === '=');
    if (!exact || nameMatchers.length !== 1) {
      return 'Queries must name the metric exactly, for example adsp_form_submissions_total{...}.';
    }
    if (!approved.has(exact.value)) {
      return `Metric ${exact.value} isn't available to tenants.`;
    }
  }
  return undefined;
}

// A selector matching only approved metrics, for label requests that don't give one.
export function approvedSelector(approved: Set<string>): string {
  return `{__name__=~"${[...approved].sort().join('|')}"}`;
}
