import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as pele from 'pele';
import { findVennBlock, isInCodeBlock } from '../src/block.ts';
import {
  addCircle, commonArea, fromTemplate, key, openMermaid, regions, removeCircle, setsAt, settleTexts, spot, strayTexts, toMermaid,
} from '../src/venn.ts';

const open = (source: string) => openMermaid(source, pele);
const circle = (d: ReturnType<typeof open>, id: string) => d.circles.find((c) => c.id === id)!;

test('common area matches known geometry', () => {
  const unit = (x: number, r = 1) => ({ id: 'x', x, y: 0, r });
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
  circle(d, 'B').r = 70;
  const again = open(toMermaid(d));
  const share = (x: typeof d) => commonArea(x.circles) / commonArea([circle(x, 'B')]);
  assert.ok(Math.abs(share(d) - share(again)) < 0.01, `${share(d)} became ${share(again)}`);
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

test('resizing a circle changes only its own size', () => {
  const d = open('venn-beta\n  set A:1234\n  set B:1000');
  circle(d, 'A').r *= 2;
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

test('text in a nested circle is saved when a thin overlap hides its region', () => {
  const d = fromTemplate('two');
  d.circles = ([['A', 204, 280, 200], ['B', 400, 280, 60], ['C', 596, 280, 200], ['D', 400, 328, 20]] as const).map(
    ([id, x, y, r]) => ({ id, x, y, r }),
  );
  d.texts.push({ sets: setsAt(d, { x: 400, y: 318 }), label: 'keep' });
  assert.match(toMermaid(d), /keep/);
  circle(d, 'D').y = 310;
  assert.match(toMermaid(d), /keep/);
  assert.equal(strayTexts(d).length, 0);
  settleTexts(d, ['D']);
  assert.match(toMermaid(d), /keep/);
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

/** Where the note shows each label. */
const labels = (source: string) =>
  new Map([...pele.render(source).svg.matchAll(/<text [^>]*? x="([\d.-]+)" y="([\d.-]+)"[^>]*>([^<]+)/g)].map(([, x, y, text]) => [text, { x: Number(x), y: Number(y) }]));
const assertApart = (source: string, a: string, b: string) => {
  const [p, q] = [labels(source).get(a)!, labels(source).get(b)!];
  assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 12, `"${a}" and "${b}" are drawn over each other in\n${source}`);
};
const nest = (...circles: [id: string, x: number, y: number, r: number][]) => {
  const d = fromTemplate('two');
  d.circles = circles.map(([id, x, y, r]) => ({ id, x, y, r }));
  return d;
};

test('a nested circle is its own region, and its text stays clear of its name', () => {
  const d = fromTemplate('subset');
  const b = circle(d, 'B');
  assert.deepEqual(setsAt(d, b), ['B']);
  assert.deepEqual(setsAt(d, { x: b.x - 120, y: b.y }), ['A']);
  d.texts.push({ sets: setsAt(d, b), label: 'Shared' });
  assert.match(toMermaid(d), /set B:\S+\n    text t1\["Shared"\]\n  union A,B:/);
  assertApart(toMermaid(d), 'B', 'Shared');
});

test('circles nested two levels deep are separate regions', () => {
  const d = nest(['A', 400, 280, 200], ['B', 420, 280, 130], ['C', 450, 280, 65]);
  for (const [x, id] of [[210, 'A'], [310, 'B'], [450, 'C']] as const) {
    assert.deepEqual(setsAt(d, { x, y: 280 }), [id]);
    d.texts.push({ sets: setsAt(d, { x, y: 280 }), label: `in ${id}` });
  }
  for (const id of ['A', 'B', 'C']) assertApart(toMermaid(d), id, `in ${id}`);
  assert.deepEqual(setsAt(open(toMermaid(d)), circle(open(toMermaid(d)), 'C')), ['C']);
});

test('a nested circle that overlaps a third one keeps that overlap as a region', () => {
  const d = nest(['A', 400, 280, 160], ['B', 480, 280, 70], ['C', 580, 280, 90]);
  assert.deepEqual(setsAt(d, { x: 440, y: 280 }), ['B']);
  assert.deepEqual(setsAt(d, { x: 520, y: 280 }), ['B', 'C']);
  assert.deepEqual(setsAt(d, { x: 535, y: 340 }), ['A', 'C']);
  assert.ok(spot(d, regions(d).find((r) => key(r.sets) === key(['B']))!).x < 480, 'the name of B must stay out of C');

  d.texts.push({ sets: ['A', 'B', 'C'], label: 'both' });
  assert.match(toMermaid(d), /union B,C\["both"\]/);
  settleTexts(d, ['A']);
  circle(d, 'A').x -= 1000;
  assert.equal(strayTexts(d).length, 0);
});

test('a label on an overlap that becomes nested is saved in the inner set', () => {
  const d = fromTemplate('two');
  d.texts.push({ sets: ['A', 'B'], label: 'Shared' });
  Object.assign(circle(d, 'B'), { x: circle(d, 'A').x + 20, r: 60 });
  assert.match(toMermaid(d), /set B:\S+\n    text t1\["Shared"\]/);
  assertApart(toMermaid(d), 'B', 'Shared');
});

const LABELLED = 'venn-beta\n  set A:20\n  set B:5\n    text t1["Own"]\n  union A,B["Shared"]:5\n    text t2["More"]';

test('an existing label on nested sets is saved unchanged until its sets change', () => {
  assert.equal(toMermaid(open(LABELLED)), LABELLED);

  const moved = open(LABELLED);
  circle(moved, 'B').x -= 4;
  assert.match(toMermaid(moved), /set B:5\n    text t3\["Shared"\]\n    text t1\["Own"\]\n    text t2\["More"\]\n  union A,B:5$/);

  const added = open(LABELLED);
  settleTexts(added, ['B']);
  added.texts.push({ sets: ['B'], label: 'New' });
  for (const label of ['Own', 'Shared', 'More', 'New']) assertApart(toMermaid(added), 'B', label);
});

test('text in a nested circle goes with it when it leaves its parent', () => {
  const d = open(LABELLED);
  settleTexts(d, ['B']);
  circle(d, 'B').x += 1000;
  assert.equal(strayTexts(d).length, 0);
  assert.deepEqual(d.texts.map((t) => [t.sets, t.label]), [[['B'], 'Shared'], [['B'], 'Own'], [['B'], 'More']]);
});

test('text is not stray while the region that shows it is visible', () => {
  const d = nest(['A', 300, 280, 200], ['B', 350.5, 280, 150], ['C', 519.5, 280, 20]);
  d.texts.push({ sets: ['A', 'B', 'C'], label: 'edge' });
  assert.match(toMermaid(d), /union B,C\["edge"\]/);
  assert.equal(strayTexts(d).length, 0);
});

test('text in a removed nested circle stays in the circle around it', () => {
  const d = nest(['A', 400, 280, 200], ['B', 420, 280, 130], ['C', 450, 280, 65]);
  d.texts.push({ sets: ['C'], label: 'inner' }, { sets: ['A', 'B', 'C'], label: 'shared' });
  removeCircle(d, 'C');
  assert.deepEqual(d.texts.map((t) => t.sets), [['B'], ['B']]);
  removeCircle(d, 'B');
  assert.deepEqual(d.texts.map((t) => t.sets), [['A'], ['A']]);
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
