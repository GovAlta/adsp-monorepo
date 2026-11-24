export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/** Unchanged lines left out of a diff, away from any change. */
export interface SkippedLines {
  kind: 'skipped';
  count: number;
}

export type DiffRow = DiffLine | SkippedLines;

/** Above this many line pairs, texts are shown as replaced rather than searched for lines in common. */
const MAX_COMPARED_PAIRS = 2_000_000;
/** Unchanged lines shown around each change. */
const DEFAULT_CONTEXT = 2;

function splitLines(text: string): string[] {
  return text ? text.replace(/\r\n/g, '\n').split('\n') : [];
}

function linesOf(kind: DiffLine['kind'], lines: string[]): DiffLine[] {
  return lines.map((text) => ({ kind, text }));
}

/** For each pair of positions, the length of the longest run of lines the rest of both texts have in common. */
function commonLengths(before: string[], after: string[]): Uint32Array[] {
  const lengths = Array.from({ length: before.length + 1 }, () => new Uint32Array(after.length + 1));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      lengths[i][j] =
        before[i] === after[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  return lengths;
}

/** Diffs lines that differ at both ends, keeping the most lines in common; removals come before additions. */
function diffChangedLines(before: string[], after: string[]): DiffLine[] {
  if (before.length * after.length > MAX_COMPARED_PAIRS) {
    return [...linesOf('removed', before), ...linesOf('added', after)];
  }
  const lengths = commonLengths(before, after);
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      lines.push({ kind: 'same', text: before[i] });
      i++;
      j++;
    } else if (lengths[i + 1][j] >= lengths[i][j + 1]) {
      lines.push({ kind: 'removed', text: before[i++] });
    } else {
      lines.push({ kind: 'added', text: after[j++] });
    }
  }
  return [...lines, ...linesOf('removed', before.slice(i)), ...linesOf('added', after.slice(j))];
}

/** The lines removed from, added to, and kept from `before` to make `after`, in order. */
export function diffLines(before: string, after: string): DiffLine[] {
  const beforeLines = splitLines(before);
  const afterLines = splitLines(after);

  let start = 0;
  while (start < beforeLines.length && start < afterLines.length && beforeLines[start] === afterLines[start]) {
    start++;
  }
  let beforeEnd = beforeLines.length;
  let afterEnd = afterLines.length;
  while (beforeEnd > start && afterEnd > start && beforeLines[beforeEnd - 1] === afterLines[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }

  return [
    ...linesOf('same', beforeLines.slice(0, start)),
    ...diffChangedLines(beforeLines.slice(start, beforeEnd), afterLines.slice(start, afterEnd)),
    ...linesOf('same', beforeLines.slice(beforeEnd)),
  ];
}

/** Keeps the changes and a few unchanged lines around each; longer unchanged runs become one skipped row. */
export function collapseUnchanged(lines: DiffLine[], context = DEFAULT_CONTEXT): DiffRow[] {
  const nearChange = lines.map((_, index) =>
    lines.slice(Math.max(0, index - context), index + context + 1).some(({ kind }) => kind !== 'same'),
  );
  const rows: DiffRow[] = [];
  let hidden: DiffLine[] = [];
  const flushHidden = () => {
    // Skipping a single line saves nothing, so it's shown.
    rows.push(...(hidden.length > 1 ? [{ kind: 'skipped' as const, count: hidden.length }] : hidden));
    hidden = [];
  };

  lines.forEach((line, index) => {
    if (nearChange[index]) {
      flushHidden();
      rows.push(line);
    } else {
      hidden.push(line);
    }
  });
  flushHidden();
  return rows;
}
