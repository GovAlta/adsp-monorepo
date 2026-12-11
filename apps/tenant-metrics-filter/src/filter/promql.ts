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

// A name regex of only literal name characters, groups and alternation, such as adsp_file_(uploads_total|deletions_total).
const LITERAL_NAMES = /^[a-zA-Z0-9_:()|]*$/;
const NAME_CHARACTER = /[a-zA-Z0-9_:]/;
// More names than this can't all be approved, and a pattern like (a|b)(a|b)(a|b)... would otherwise grow without limit.
const MAX_EXPANDED_NAMES = 100;

class NotLiteralNamesError extends Error {}

/**
 * Every metric name a name regex matches, when it is made only of literal names, groups and alternation; undefined for
 * any other regex. Prometheus anchors name regexes, so these are all the names it can match.
 */
export function expandNames(pattern: string): string[] | undefined {
  if (!LITERAL_NAMES.test(pattern)) {
    return undefined;
  }
  let position = 0;

  // alternatives := sequence ('|' sequence)*
  function alternatives(): Set<string> {
    const names = sequence();
    while (pattern[position] === '|') {
      position++;
      sequence().forEach((name) => names.add(name));
      if (names.size > MAX_EXPANDED_NAMES) {
        throw new NotLiteralNamesError();
      }
    }
    return names;
  }

  // sequence := (literal | '(' alternatives ')')*
  function sequence(): Set<string> {
    let names = new Set(['']);
    while (position < pattern.length && pattern[position] !== '|' && pattern[position] !== ')') {
      let part: Set<string>;
      if (pattern[position] === '(') {
        position++;
        part = alternatives();
        if (pattern[position] !== ')') {
          throw new NotLiteralNamesError();
        }
        position++;
      } else {
        const start = position;
        while (position < pattern.length && NAME_CHARACTER.test(pattern[position])) {
          position++;
        }
        part = new Set([pattern.slice(start, position)]);
      }
      names = new Set([...names].flatMap((prefix) => [...part].map((suffix) => prefix + suffix)));
      if (names.size > MAX_EXPANDED_NAMES) {
        throw new NotLiteralNamesError();
      }
    }
    return names;
  }

  try {
    const names = alternatives();
    return position === pattern.length ? [...names] : undefined;
  } catch (err) {
    if (err instanceof NotLiteralNamesError) {
      return undefined;
    }
    throw err;
  }
}

function namesOf(matcher: { type: string; value: string }): string[] | undefined {
  if (matcher.type === '=') {
    return [matcher.value];
  }
  return matcher.type === '=~' ? expandNames(matcher.value) : undefined;
}

/**
 * Why the query isn't allowed, or undefined when it is: each selector must name approved metrics, either exactly or with
 * a regex that lists them (`{__name__=~"adsp_file_(uploads_total|downloads_total)"}`), as tenant dashboard variables
 * do. Selectors without a metric name, or with any other name pattern (`{__name__=~"adsp_.*"}`), are refused.
 */
export function checkApprovedMetrics(tree: PromqlNode, approved: Set<string>): string | undefined {
  for (const selector of findSelectors(tree)) {
    const nameMatchers = (selector.matchers ?? []).filter(({ name }) => name === '__name__');
    const names = nameMatchers.length === 1 ? namesOf(nameMatchers[0]) : undefined;
    if (!names) {
      return 'Queries must name the metric exactly, for example adsp_form_submissions_total{...}, or list the names, for example {__name__=~"adsp_file_(uploads_total|downloads_total)"}.';
    }
    const unapproved = names.find((name) => !approved.has(name));
    if (unapproved !== undefined) {
      return `Metric ${unapproved} isn't available to tenants.`;
    }
  }
  return undefined;
}

// A selector matching only approved metrics, for label requests that don't give one.
export function approvedSelector(approved: Set<string>): string {
  return `{__name__=~"${[...approved].sort().join('|')}"}`;
}
