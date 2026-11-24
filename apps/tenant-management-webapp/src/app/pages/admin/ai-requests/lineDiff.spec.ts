import { collapseUnchanged, diffLines, DiffLine } from './lineDiff';

const same = (text: string): DiffLine => ({ kind: 'same', text });
const added = (text: string): DiffLine => ({ kind: 'added', text });
const removed = (text: string): DiffLine => ({ kind: 'removed', text });

describe('diffLines', () => {
  it('keeps every line of an unchanged template', () => {
    // Arrange
    const header = '<div class="hdr">\n  <h2>Invoice</h2>\n</div>';

    // Act
    const lines = diffLines(header, header);

    // Assert
    expect(lines).toEqual([same('<div class="hdr">'), same('  <h2>Invoice</h2>'), same('</div>')]);
  });

  it('shows a replaced line as removed, then added', () => {
    // Act
    const lines = diffLines('<h2>Invoice</h2>', '<h2>Invoice {{invoiceNumber}}</h2>');

    // Assert
    expect(lines).toEqual([removed('<h2>Invoice</h2>'), added('<h2>Invoice {{invoiceNumber}}</h2>')]);
  });

  it('shows lines added between kept lines', () => {
    // Act
    const lines = diffLines(
      '<table class="items"></table>\n</body>',
      '<table class="items"></table>\n<table class="totals"></table>\n</body>',
    );

    // Assert
    expect(lines).toEqual([
      same('<table class="items"></table>'),
      added('<table class="totals"></table>'),
      same('</body>'),
    ]);
  });

  it('shows a removed line between kept lines', () => {
    // Act
    const lines = diffLines(
      '.hdr { display: flex; }\n.old { color: red; }\n.logo { width: 120px; }',
      '.hdr { display: flex; }\n.logo { width: 120px; }',
    );

    // Assert
    expect(lines).toEqual([
      same('.hdr { display: flex; }'),
      removed('.old { color: red; }'),
      same('.logo { width: 120px; }'),
    ]);
  });

  it('keeps lines in common between changes', () => {
    // Act
    const lines = diffLines('a header\nitems\nold footer', 'new header\nitems\nnew footer');

    // Assert
    expect(lines).toEqual([
      removed('a header'),
      added('new header'),
      same('items'),
      removed('old footer'),
      added('new footer'),
    ]);
  });

  it('shows every line as added to an empty field', () => {
    // Act
    const lines = diffLines('', '.hdr { display: flex; }\n.logo { width: 120px; }');

    // Assert
    expect(lines).toEqual([added('.hdr { display: flex; }'), added('.logo { width: 120px; }')]);
  });

  it('treats Windows line endings like any other', () => {
    // Act
    const lines = diffLines('Dear {{name}},\r\nThanks', 'Dear {{name}},\nThanks');

    // Assert
    expect(lines).toEqual([same('Dear {{name}},'), same('Thanks')]);
  });
});

describe('collapseUnchanged', () => {
  const lines = [
    same('line 1'),
    same('line 2'),
    same('line 3'),
    same('line 4'),
    same('line 5'),
    added('new line'),
    same('line 6'),
  ];

  it('keeps two unchanged lines around a change and skips the rest', () => {
    // Act
    const rows = collapseUnchanged(lines);

    // Assert
    expect(rows).toEqual([
      { kind: 'skipped', count: 3 },
      same('line 4'),
      same('line 5'),
      added('new line'),
      same('line 6'),
    ]);
  });

  it('shows a single unchanged line rather than skipping it', () => {
    // Act
    const rows = collapseUnchanged(lines.slice(2));

    // Assert
    expect(rows).toEqual(lines.slice(2));
  });

  it('skips a template with no change as one row', () => {
    // Act
    const rows = collapseUnchanged([same('line 1'), same('line 2'), same('line 3')]);

    // Assert
    expect(rows).toEqual([{ kind: 'skipped', count: 3 }]);
  });
});
