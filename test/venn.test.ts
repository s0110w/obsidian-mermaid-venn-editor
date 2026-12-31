import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as pele from 'pele';
import { findVennBlock, isInCodeBlock } from '../src/block.ts';
import {
  addCircle, commit, commonArea, deleteCircle, fromTemplate, openMermaid, regions, removeCircle, resizeCircle, setsAt, settle, strayTexts, toMermaid,
} from '../src/venn.ts';

const open = (source: string) => openMermaid(source, pele);
const circle = (d: ReturnType<typeof open>, id: string) => d.circles.find((c) => c.id === id)!;

test('common area matches known geometry', () => {
  const unit = (x: number, r = 1) => ({ x, y: 0, r });
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-3, `${a} is not near ${b}`);
  near(commonArea([unit(0)]), Math.PI);
  near(commonArea([unit(0), unit(1)]), (2 * Math.PI) / 3 - Math.sqrt(3) / 2);
  near(commonArea([unit(0), unit(0.1, 0.5)]), Math.PI / 4);
  assert.equal(commonArea([unit(0), unit(2)]), 0);
});

test('a drawing becomes sets, overlaps, sizes and texts', () => {
  const d = fromTemplate('two');
  d.title = 'Team';
  circle(d, 'A').label = 'Frontend';
  d.texts.push({ sets: ['A', 'B'], label: 'API' }, { sets: ['A', 'B'], label: 'Types' }, { sets: ['A'], label: 'React' });
  const lines = toMermaid(d).split('\n');
  assert.deepEqual(lines.map((l) => l.replace(/:\d+\.\d+$/, ':N')), [
    'venn-beta',
    '  title Team',
    '  set A["Frontend"]:100',
    '    text t1["React"]',
    '  set B:100',
    '  union A,B["API"]:N',
    '    text t2["Types"]',
  ]);
});

test('circles that do not touch produce no union, and nested circles produce a full overlap', () => {
  const d = fromTemplate('two');
  circle(d, 'B').x += 400;
  assert.doesNotMatch(toMermaid(d), /union/);

  const nested = open(toMermaid(fromTemplate('subset')));
  const [a, b] = [circle(nested, 'A'), circle(nested, 'B')];
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) + b.r <= a.r * 1.01, 'B must be drawn inside A');
});

test('three circles produce every overlap', () => {
  const unions = toMermaid(fromTemplate('three')).match(/union \S+?(?=:|$)/gm);
  assert.deepEqual(unions, ['union A,B', 'union A,C', 'union B,C', 'union A,B,C']);
});

test('Obsidian draws the overlap at the size that the canvas shows', () => {
  const d = fromTemplate('two');
  resizeCircle(d, 'B', 70);
  const again = open(toMermaid(d));
  const share = (x: typeof d) => commonArea(x.circles) / commonArea([circle(x, 'B')]);
  assert.ok(Math.abs(share(d) - share(again)) < 0.01, `${share(d)} became ${share(again)}`);
});

const ratio = (d: ReturnType<typeof open>, inner: string, outer: string) => circle(d, inner).r / circle(d, outer).r;

function assertInside(d: ReturnType<typeof open>, inner: string, outer: string) {
  const [a, b] = [circle(d, outer), circle(d, inner)];
  const out = Math.hypot(a.x - b.x, a.y - b.y) + b.r - a.r;
  assert.ok(out < b.r * 0.001, `${inner} is ${((100 * out) / b.r).toFixed(1)}% of its radius outside ${outer}`);
}

function assertMatchesNote(d: ReturnType<typeof open>, inner: string, outer: string) {
  const note = open(toMermaid(d));
  assertInside(d, inner, outer);
  assertInside(note, inner, outer);
  const [canvas, drawn] = [ratio(d, inner, outer), ratio(note, inner, outer)];
  assert.ok(Math.abs(canvas - drawn) < 0.005, `the canvas shows a ratio of ${canvas}, but the note shows ${drawn}`);
}

for (const r of [75, 48, 40, 20]) {
  test(`the inner circle of the Subset template stays inside at a radius of ${r}`, () => {
    const d = fromTemplate('subset');
    resizeCircle(d, 'B', r);
    assertMatchesNote(d, 'B', 'A');
  });
}

test('a small circle grows with the largest circle', () => {
  const resized = fromTemplate('subset');
  resizeCircle(resized, 'B', 48);
  resizeCircle(resized, 'A', 250);
  assertMatchesNote(resized, 'B', 'A');

  const added = fromTemplate('subset');
  resizeCircle(added, 'B', 48);
  addCircle(added, { x: 400, y: 280 }, 250);
  assertMatchesNote(added, 'B', 'C');
});

const FULL = `---
config:
  theme: dark
---
%% top
venn-beta
  title Team; overlap
  set A["Al #quot;x#quot; ]"]:20
    text t1["React"]
  set "Foo Bar":12
  union A,"Foo Bar"["AB"]:3
    text t2
  style A fill:#ff6b6b, stroke-width:2
  style A,"Foo Bar" fill:rgb(1, 2, 3), color:#222
  style t1 color:#5c0000`.replace('Team; overlap', 'Team #35;1');

test('an untouched diagram is saved unchanged', () => {
  assert.equal(toMermaid(open(FULL)), FULL);
  const defaults = 'venn-beta\n  set A\n  set B\n  set C\n  union A,B,C["All"]';
  assert.equal(toMermaid(open(defaults)), defaults);
  const disjoint = 'venn-beta\n  set A:30\n  set B:1\n  union A,B:0';
  assert.equal(toMermaid(open(disjoint)), disjoint);
});

test('comments and directives inside the block survive', () => {
  const saved = toMermaid(open('venn-beta\n  set A["50%% x"]:20 %% core team\n  %% keep me\n  set B\n%%{init: {\n  "theme": "dark"\n}}%%'));
  for (const note of [/^%% core team$/m, /^%% keep me$/m, /^%%\{init: \{\n  "theme": "dark"\n\}\}%%$/m, /A\["50%% x"\]:20$/m]) {
    assert.match(saved, note);
  }
  assert.equal(toMermaid(open(saved)), saved);
});

test('moving a circle changes its overlaps but not its size', () => {
  const d = open('venn-beta\n  set US:125836021\n  set SF:67421\n  set A:1234\n  union US,A:600');
  circle(d, 'SF').x += 4;
  circle(d, 'A').x += 1000;
  const saved = toMermaid(d);
  for (const line of ['set US:125836021', 'set SF:67421', 'set A:1234']) assert.ok(saved.includes(line), saved);
  assert.doesNotMatch(saved, /union US,A/);
});

test('a set far smaller than the largest one can move inside it and keeps its size', () => {
  const d = open('venn-beta\n  set US:125836021\n  set SF:67421\n  union US,SF:100');
  Object.assign(circle(d, 'SF'), { x: circle(d, 'US').x + 50, y: circle(d, 'US').y });
  assert.match(toMermaid(d), /set US:125836021\n  set SF:67421\n/);
  assertMatchesNote(d, 'SF', 'US');

  for (const r of [160, 60]) {
    circle(d, 'SF').x = circle(d, 'US').x;
    resizeCircle(d, 'US', r);
    assert.match(toMermaid(d), /set SF:67421\n/);
    assertMatchesNote(d, 'SF', 'US');
  }

  resizeCircle(d, 'SF', 10);
  assert.match(toMermaid(d), /set SF:67421\n/);
  resizeCircle(d, 'SF', 40);
  assert.doesNotMatch(toMermaid(d), /set SF:67421\n/);
  assertMatchesNote(d, 'SF', 'US');
});

/** The share of the smaller circle that lies inside the larger one. */
const share = (d: ReturnType<typeof open>, a: string, b: string) =>
  commonArea([circle(d, a), circle(d, b)]) / (Math.PI * Math.min(circle(d, a).r, circle(d, b).r) ** 2);

function assertSameShare(d: ReturnType<typeof open>, a: string, b: string) {
  const [canvas, note] = [share(d, a, b), share(open(toMermaid(d)), a, b)];
  assert.ok(Math.abs(canvas - note) < 0.02, `the canvas shows a share of ${canvas}, but the note shows ${note}`);
}

test('a set that the note drew inside another stays inside when a third set grows', () => {
  const d = open('venn-beta\n  set A:100\n  set B:66.9\n  set C:9.04\n  union B,C:9.04');
  resizeCircle(d, 'A', 115);
  settle(d, pele);
  assertMatchesNote(d, 'C', 'B');
});

test('an overlap between small sets that you do not touch keeps its size and label', () => {
  const source = 'venn-beta\n  set US:1000\n  set SF:5\n  set LA:4\n  union SF,LA["both"]:3';
  const edits: ((d: ReturnType<typeof open>) => void)[] = [
    (d) => resizeCircle(d, 'US', 60),
    (d) => resizeCircle(d, 'US', 200),
    (d) => addCircle(d, { x: 60, y: 60 }, 200),
    (d) => deleteCircle(d, 'US', pele),
  ];
  for (const edit of edits) {
    const d = open(source);
    edit(d);
    settle(d, pele);
    assert.match(toMermaid(d), /  set SF:5\n  set LA:4\n[^]*union SF,LA\["both"\]:3$/m);
    assert.equal(strayTexts(d).length, 0);
    assertSameShare(d, 'SF', 'LA');
  }
});

test('a circle drawn around a small set holds it in the note after the largest set is deleted', () => {
  const d = open('venn-beta\n  set US:1000\n  set SF:5\n  set LA:4\n  union SF,LA["both"]:3');
  deleteCircle(d, 'US', pele);
  const { x, y, r } = circle(d, 'LA');
  addCircle(d, { x, y }, r * 1.5);
  settle(d, pele);
  assertMatchesNote(d, 'LA', 'A');
});

test('deleting the largest set keeps the overlaps that the canvas shows', () => {
  const d = open('venn-beta\n  set US:125836021\n  set CA:395382\n  set SF:67421');
  Object.assign(circle(d, 'SF'), { x: circle(d, 'CA').x + circle(d, 'CA').r, y: circle(d, 'CA').y });
  const before = share(d, 'SF', 'CA');
  deleteCircle(d, 'US', pele);
  assert.ok(Math.abs(share(d, 'SF', 'CA') - before) < 0.02);
  assertSameShare(d, 'SF', 'CA');
  assert.match(toMermaid(d), /set CA:395382\n  set SF:67421\n/);

  resizeCircle(d, 'CA', circle(d, 'CA').r * 1.1);
  assert.match(toMermaid(d), /set CA:478000\n  set SF:67421\n/);
});

test('sets with a size of 0 do not affect new circles', () => {
  const d = open('venn-beta\n  set A:100\n  set B:0');
  deleteCircle(d, 'A', pele);
  addCircle(d, { x: 100, y: 100 });
  settle(d, pele);
  assert.doesNotMatch(toMermaid(d), /set A:0/);
});

test('resizing a circle changes only its own size', () => {
  const d = open('venn-beta\n  set A:1234\n  set B:1000');
  resizeCircle(d, 'A', circle(d, 'A').r * 2);
  assert.match(toMermaid(d), /set A:4940\n  set B:1000\n/);
});

test('a set whose id cannot be matched is refused', () => {
  assert.throws(() => open('venn-beta\n  set "C#35;"["C sharp"]:20\n  set B:12'));
});

test('an overlap too thin to save does not accept text', () => {
  const d = fromTemplate('two');
  circle(d, 'B').x = circle(d, 'A').x + 215.5;
  const sets = setsAt(d, { x: circle(d, 'A').x + 107.75, y: 280 });
  assert.equal(sets.length, 1);
  d.texts.push({ sets, label: 'x' });
  assert.equal(strayTexts(d).length, 0);
});

test('empty texts are not saved', () => {
  const d = fromTemplate('two');
  d.texts.push({ sets: ['A'], label: '' }, { sets: ['A', 'B'], label: ' ' });
  assert.doesNotMatch(toMermaid(d), /text|\[/);
});

test('an empty comment does not stop a save', () => {
  for (const source of ['venn-beta\n  set A\n  %%\n  set B', 'venn-beta\n  set A %%\n  set B']) {
    assert.equal(toMermaid(open(toMermaid(open(source)))), 'venn-beta\n  set A\n  set B');
  }
});

test('an empty text without a region is not reported', () => {
  const d = fromTemplate('two');
  d.texts.push({ sets: ['A', 'B'], label: '' });
  circle(d, 'B').x += 400;
  assert.equal(strayTexts(d).length, 0);
});

test('style values that need quotes stay valid', () => {
  const source = 'venn-beta\n  set A\n  style A font-family:"Inter.var", cursor:"text", fill:red';
  assert.equal(toMermaid(open(source)), source);
});

test('styles go with a removed set, and new ids do not pick up old styles', () => {
  const d = open('venn-beta\n  set A\n    text t1["x"]\n  set B\n  style B fill:#ff0000\n  style t1 color:#00ff00');
  removeCircle(d, 'B');
  d.texts = [{ sets: ['A'], label: 'new' }];
  assert.doesNotMatch(toMermaid(d), /style/);
});

test('more sets than the editor supports are refused', () => {
  const source = (n: number) => ['venn-beta', ...Array.from({ length: n }, (_, i) => `  set S${i}`)].join('\n');
  assert.equal(open(source(8)).circles.length, 8);
  assert.throws(() => open(source(9)));
});

test('special characters in labels and titles survive', () => {
  const d = fromTemplate('two');
  d.title = 'C#; "日本語"';
  circle(d, 'A').label = 'a "b" ] <x> %% c';
  d.texts.push({ sets: ['A'], label: '集合; #1' });
  const again = open(toMermaid(d));
  assert.equal(again.title, d.title);
  assert.equal(circle(again, 'A').label, 'a "b" ] <x> %% c');
  assert.equal(again.texts[0]!.label, '集合; #1');
});

test('a text whose region disappears is reported', () => {
  const d = fromTemplate('two');
  d.texts.push({ sets: ['A', 'B'], label: 'both' });
  assert.equal(strayTexts(d).length, 0);
  circle(d, 'B').x += 400;
  assert.equal(strayTexts(d).length, 1);
});

test('removing a set keeps its shared texts and frees its id', () => {
  const d = fromTemplate('two');
  d.texts.push({ sets: ['A', 'B'], label: 'both' }, { sets: ['B'], label: 'only B' });
  removeCircle(d, 'B');
  assert.deepEqual(d.texts.map((t) => [t.sets, t.label]), [[['A'], 'both']]);
  assert.equal(addCircle(d, { x: 0, y: 0 }).id, 'B');
});

test('a point maps to the sets that contain it', () => {
  const d = fromTemplate('two');
  assert.deepEqual(setsAt(d, { x: 400, y: 280 }), ['A', 'B']);
  assert.deepEqual(setsAt(d, { x: 260, y: 280 }), ['A']);
  assert.deepEqual(setsAt(d, { x: 5, y: 5 }), []);
  assert.equal(regions(d).length, 3);
});

test('an overlap drawn earlier survives when the largest circle is resized', () => {
  for (const r of [60, 160]) {
    const d = open('venn-beta\n  set US:1000\n  set SF:5\n  set LA:4');
    Object.assign(circle(d, 'LA'), { x: circle(d, 'SF').x + 45, y: circle(d, 'SF').y });
    d.texts.push({ sets: ['SF', 'LA'], label: 'both' });
    const drawn = toMermaid(d);
    const union = /union SF,LA\["both"\]:([\d.]+)/;
    commit(d, pele);
    assert.equal(toMermaid(d), drawn);
    resizeCircle(d, 'US', r);
    settle(d, pele);
    assert.match(toMermaid(d), /set SF:5\n  set LA:4\n/);
    assert.match(toMermaid(d), union);
    assert.equal(strayTexts(d).length, 0);
  }
});

test('resizing in a hand-drawn diagram does not lay it out again', () => {
  const d = fromTemplate('subset');
  resizeCircle(d, 'B', 20);
  const { x, y } = circle(d, 'A');
  for (const r of [200, 160]) {
    commit(d, pele);
    resizeCircle(d, 'A', r);
    settle(d, pele);
    assert.deepEqual([circle(d, 'A').x, circle(d, 'A').y], [x, y]);
    assert.ok(Math.abs(circle(d, 'A').r - r) < 0.5);
  }
});

test('a set keeps its size when other circles grow, shrink, or go', () => {
  const drawn = fromTemplate('subset');
  resizeCircle(drawn, 'B', 48);
  const size = circle(drawn, 'B').size;
  const c = addCircle(drawn, { x: 400, y: 280 }, 250);
  settle(drawn, pele);
  deleteCircle(drawn, c.id, pele);
  assert.equal(circle(drawn, 'B').size, size);
  assert.ok(Math.abs(circle(drawn, 'B').r - 48) < 0.5);

  const opened = open('venn-beta\n  set A:100\n  set B:20');
  resizeCircle(opened, 'B', 36);
  const b = circle(opened, 'B').size;
  for (const factor of [1.6, 1 / 1.6]) {
    commit(opened, pele);
    resizeCircle(opened, 'A', circle(opened, 'A').r * factor);
    settle(opened, pele);
  }
  assert.equal(circle(opened, 'B').size, b);
});

test('a new layout keeps the scale of the canvas', () => {
  const d = open('venn-beta\n  set US:1000\n  set SF:5\n  set LA:4\n  union SF,LA:3');
  commit(d, pele);
  resizeCircle(d, 'US', 160);
  settle(d, pele);
  assert.ok(Math.abs(circle(d, 'US').r - 160) < 0.5);
});

test('circles stay in place when the rescaled ones overlap nothing', () => {
  const d = open('venn-beta\n  set US:1000\n  set SF:5\n  set LA:4');
  circle(d, 'US').x -= 40;
  const before = d.circles.map(({ id, x, y }) => ({ id, x, y }));
  commit(d, pele);
  resizeCircle(d, 'US', circle(d, 'US').r * 1.1);
  settle(d, pele);
  assert.deepEqual(d.circles.map(({ id, x, y }) => ({ id, x, y })), before);
});

test('a deletion fits the drawing to the canvas again if only tiny circles are left', () => {
  const d = open('venn-beta\n  set US:1000\n  set SF:5\n  set LA:4\n  union SF,LA:3');
  commit(d, pele);
  resizeCircle(d, 'US', 60);
  settle(d, pele);
  deleteCircle(d, 'US', pele);
  assert.ok(Math.abs(circle(d, 'SF').r - 110) < 0.1);
});

test('a circle that returns to its radius keeps the exact size', () => {
  const d = open('venn-beta\n  set A:1234\n  set B:1000');
  const { r } = circle(d, 'A');
  resizeCircle(d, 'A', r);
  assert.match(toMermaid(d), /set A:1234\n/);
});

test('extreme sizes do not block an edit', () => {
  const d = open('venn-beta\n  set A:9000000000000000000000\n  set B:5\n  set C:4\n  union B,C:3');
  assert.match(toMermaid(d), /set A:9000000000000000000000\n/);
  deleteCircle(d, 'A', pele);
  assert.equal(d.circles.length, 2);
  assert.throws(() => open(`venn-beta\n  set A:${'9'.repeat(400)}\n  set B`));
});

test('sizes are written without exponents', () => {
  const source = 'venn-beta\n  set A:0.0000002\n  set B:0.0000001\n  union A,B:0';
  const d = open(source);
  assert.equal(toMermaid(d), source);
  circle(d, 'A').x += 4;
  assert.deepEqual(open(toMermaid(d)).circles.length, 2);
});

test('syntax errors are thrown', () => {
  assert.throws(() => open('venn-beta\n  union A,B'));
});

test('the block at the cursor is found', () => {
  const lines = ['x', '```mermaid', 'venn-beta', '  set A', '```', '> - ```mermaid', '>   venn', '>     set B', '>   ```', '```mermaid', 'pie', '```'];
  assert.deepEqual(findVennBlock(lines, 1), { from: 1, to: 4, prefix: '', source: 'venn-beta\n  set A' });
  assert.deepEqual(findVennBlock(lines, 7), { from: 5, to: 8, prefix: '>   ', source: 'venn\n  set B' });
  for (const outside of [0, 10]) assert.equal(findVennBlock(lines, outside), undefined);
  assert.equal(findVennBlock(['```mermaid', 'venn-beta'], 1), undefined);
  assert.equal(findVennBlock(['```mermaid\r', 'venn-beta\r', '  set A\r', '```\r'], 1)?.source, 'venn-beta\n  set A');
  assert.deepEqual([0, 1, 3, 4, 10, 11].map((line) => isInCodeBlock(lines, { line, ch: lines[line]!.length })), [false, true, true, false, true, false]);
  assert.equal(isInCodeBlock(lines, { line: 4, ch: 0 }), true);
});
