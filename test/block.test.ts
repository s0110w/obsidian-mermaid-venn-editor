import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findDrawnBlock, findPart, findVennBlock } from '../src/block.ts';

const quote = (...lines: string[]) => lines.map((line) => `> ${line}`);
const venn = (id: string) => ['```mermaid', 'venn-beta', `  set ${id}`, '```'];
const flowchart = ['```mermaid', 'flowchart LR', '```'];

test('each drawn diagram is paired with its own block', () => {
  const lines = ['- x', ...quote('[!note]', ...flowchart, ...venn('A'), ...venn('A'), '- item', ...venn('B').map((line) => `  ${line}`)), '', ...venn('A')];
  const last = 1 + 1 + 3 + 4 + 4 + 1 + 4 - 1;
  const at = (index: number) => findDrawnBlock(lines, 1, last, index, 4);
  assert.equal(at(0), undefined);
  assert.deepEqual([at(1)?.from, at(2)?.from], [5, 9]);
  assert.deepEqual(at(3), { from: 14, to: 17, prefix: '>   ', source: 'venn-beta\n  set B' });
});

test('no block is paired when a hidden block makes the counts differ', () => {
  const lines = quote('[!note]', '%%', ...venn('Hidden'), '%%', ...venn('A'));
  assert.equal(findDrawnBlock(lines, 0, lines.length - 1, 0, 1), undefined);
});

test('no block is paired when raw HTML can pass for a diagram', () => {
  const lines = quote('[!note]', '<div class="mermaid">x</div>', '', ...venn('A'), '', '%%', ...venn('Hidden'), '%%');
  assert.equal(findDrawnBlock(lines, 0, lines.length - 1, 1, 2), undefined);
});

test('no block is paired when an unclosed fence makes the counts agree by chance', () => {
  const [open = '', ...rest] = venn('A');
  const hidden = ['%%', ...venn('Hidden'), '%%'];
  const inList = quote('[!note]', ...hidden, `- ${open}`, ...venn('B'));
  assert.equal(findDrawnBlock(inList, 0, inList.length - 1, 0, 2), undefined);
  const beforeOther = quote('[!note]', ...hidden, '- ```js', ...venn('B'));
  assert.equal(findDrawnBlock(beforeOther, 0, beforeOther.length - 1, 0, 1), undefined);
  const pastEnd = [...quote('[!note]', open, ...rest.slice(0, -1)), '', ...venn('B')];
  assert.equal(findDrawnBlock(pastEnd, 0, 3, 0, 1), undefined);
  const beforeStart = [...pastEnd, ...hidden];
  assert.equal(findDrawnBlock(beforeStart, 5, beforeStart.length - 1, 0, 1), undefined);
  const indented = quote('[!note]', '', '    ~~~', '', ...venn('A'), '', '    ~~~', '', ...hidden);
  assert.equal(findDrawnBlock(indented, 0, indented.length - 1, 0, 1), undefined);
  const otherMark = quote('[!note]', '- ~~~js', `- ${open}`, ...rest.map((line) => `  ${line}`), '~~~', ...venn('B'));
  assert.equal(findDrawnBlock(otherMark, 0, otherMark.length - 1, 0, 1), undefined);
});

test('inline code at the start of a line does not open a block', () => {
  assert.equal(findVennBlock(['```mermaid``` is a language', ...venn('A')], 2)?.from, 1);
});

test('an embedded part of a note is found only if it occurs once', () => {
  assert.equal(findPart('# A\n\nx\n# B\n\nx\n', '# B\n\nx\n'), 3);
  assert.equal(findPart('x\n', 'x\n'), 0);
  assert.equal(findPart('x\n\nx\n', 'x'), undefined);
  assert.equal(findPart('- x', 'y'), undefined);
  assert.equal(findPart('x\n  y\n\n[^1]: x\n      y\n', 'x\n  y'), undefined);
});
