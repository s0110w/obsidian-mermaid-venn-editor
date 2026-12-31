import type { VennModel } from 'pele';
import { splitSource } from './block.ts';

export interface Point {
  x: number;
  y: number;
}

export interface Circle extends Point {
  id: string;
  label?: string;
  r: number;
}

/** Text belongs to a region, not to a position, because Mermaid does not store positions. */
export interface Text {
  sets: string[];
  label: string;
  /** Mermaid id of a `text` node. In an overlap, the first text without an id is the `union` label. */
  id?: string;
}

export interface Style {
  targets: string[];
  props: Record<string, string>;
}

export interface Drawing {
  /** Front matter, directives and comments, kept as written. */
  head: string;
  title: string;
  circles: Circle[];
  texts: Text[];
  styles: Record<string, Style>;
  /** Mermaid size of one square pixel. */
  unit: number;
  /** What the source declared. It holds for each region whose circles have not moved. */
  origin: { circles: Record<string, Circle>; sizes: Record<string, number> };
}

export interface Region {
  sets: string[];
  circles: Circle[];
  area: number;
}

export const MAX_CIRCLES = 8;
export const CANVAS = { width: 800, height: 560 };
const DEFAULT_RADIUS = 110;
const MIN_OVERLAP = 0.005;

export const key = (sets: string[]) => JSON.stringify([...sets].sort());

/** Area common to all the circles, integrated over vertical slices. */
export function commonArea(circles: Circle[]): number {
  const left = Math.max(...circles.map((c) => c.x - c.r));
  const right = Math.min(...circles.map((c) => c.x + c.r));
  if (right <= left) return 0;
  const steps = 1000;
  const step = (right - left) / steps;
  let area = 0;
  for (let i = 0; i < steps; i++) {
    const x = left + (i + 0.5) * step;
    let top = -Infinity;
    let bottom = Infinity;
    for (const c of circles) {
      const half = Math.sqrt(Math.max(0, c.r ** 2 - (x - c.x) ** 2));
      top = Math.max(top, c.y - half);
      bottom = Math.min(bottom, c.y + half);
    }
    area += Math.max(0, bottom - top) * step;
  }
  return area;
}

const unmoved = (d: Drawing, c: Circle) => {
  const o = d.origin.circles[c.id];
  return o !== undefined && o.x === c.x && o.y === c.y && o.r === c.r;
};

/** Every set, then every visible overlap, ordered by the number of sets. */
export function regions(d: Drawing): Region[] {
  const found: Region[] = d.circles.map((c) => ({ sets: [c.id], circles: [c], area: Math.PI * c.r ** 2 }));
  for (let i = 0; i < found.length; i++) {
    const { circles } = found[i]!;
    const last = d.circles.indexOf(circles[circles.length - 1]!);
    for (const next of d.circles.slice(last + 1)) {
      const group = [...circles, next];
      const area = commonArea(group);
      const smallest = Math.PI * Math.min(...group.map((c) => c.r)) ** 2;
      if (area > smallest * MIN_OVERLAP) found.push({ sets: group.map((c) => c.id), circles: group, area });
    }
  }
  return found;
}

const encloses = (outer: Circle, inner: Circle) =>
  commonArea([outer, inner]) >= Math.PI * inner.r ** 2 * (1 - MIN_OVERLAP);

/**
 * The same region without the circles that enclose another of its circles. If B is inside A, their overlap is B.
 * Mermaid would draw a label on `union A,B` over the name of B. Of equal circles, the last one stays.
 */
export function innermost(d: Drawing, sets: string[]): string[] {
  const circles = d.circles.filter((c) => sets.includes(c.id));
  const adds = (c: Circle, i: number) => !circles.some((o, j) => (o.r - c.r || i - j) < 0 && encloses(c, o));
  return circles.filter(adds).map((c) => c.id);
}

export const contains = (c: Circle, p: Point) => Math.hypot(p.x - c.x, p.y - c.y) <= c.r;

/** The sets of the smallest region that contains the point. An overlap too thin to be a region does not count. */
export function setsAt(d: Drawing, p: Point): string[] {
  const visible = regions(d);
  const sets = visible.findLast((region) => region.circles.every((c) => contains(c, p)))?.sets ?? [];
  return textRegion(d, sets, shownKeys(d, visible));
}

/** The regions that Mermaid can draw. */
export const shownKeys = (d: Drawing, visible = regions(d)) => new Set([...visible.map((r) => key(r.sets)), ...declaredKeys(d)]);

/** Where a text in these sets goes: to the innermost circles, unless their overlap is too thin to be a region. */
export function textRegion(d: Drawing, sets: string[], shown = shownKeys(d)): string[] {
  const inner = innermost(d, sets);
  return shown.has(key(inner)) ? inner : sets;
}

/** Call this before a change to the sets. Text in a nested circle then stays with that circle, not with its parent. */
export function settleTexts(d: Drawing, sets: string[]): void {
  const shown = shownKeys(d);
  for (const t of d.texts) if (t.sets.some((id) => sets.includes(id))) t.sets = textRegion(d, t.sets, shown);
}

/** The roomiest point of a region. It avoids the other circles when there is enough room. */
export function spot(d: Drawing, region: Region): Point {
  const small = region.circles.reduce((a, b) => (b.r < a.r ? b : a));
  const outside = d.circles.filter((c) => !region.circles.includes(c) && !encloses(c, small));
  const search = (avoid: Circle[]) => {
    const steps = 40;
    let best = { x: small.x, y: small.y, margin: -Infinity };
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps; j++) {
        const x = small.x + small.r * ((2 * i) / steps - 1);
        const y = small.y + small.r * ((2 * j) / steps - 1);
        const margin = Math.min(
          ...region.circles.map((c) => c.r - Math.hypot(x - c.x, y - c.y)),
          ...avoid.map((c) => Math.hypot(x - c.x, y - c.y) - c.r),
        );
        if (margin > best.margin + 1e-9) best = { x, y, margin };
      }
    }
    return best;
  };
  const exclusive = search(outside);
  return exclusive.margin >= small.r * 0.1 ? exclusive : search([]);
}

/** Texts whose circles no longer overlap. Mermaid has no region to draw them in. */
export function strayTexts(d: Drawing, visible = regions(d)): Text[] {
  const shown = shownKeys(d, visible);
  return d.texts.filter((t) => t.label.trim() !== '' && !shown.has(key(textRegion(d, t.sets, shown))));
}

function declaredKeys(d: Drawing): string[] {
  const still = new Set(d.circles.filter((c) => unmoved(d, c)).map((c) => c.id));
  return Object.keys(d.origin.sizes).filter((k) => (JSON.parse(k) as string[]).every((id) => still.has(id)));
}

const KEYWORD = /^(set|union|text|style|title|venn|venn-beta)$/i;
const idText = (id: string) => (/^[A-Za-z_][\w-]*$/.test(id) && !KEYWORD.test(id) ? id : `"${id}"`);
const idsText = (ids: string[]) => ids.map(idText).join(',');
const labelText = (label: string) => `["${label.replace(/"/g, '#quot;').replace(/\s*\n\s*/g, '<br>')}"]`;
const titleText = (title: string) => title.replace(/[#;\n]/g, (c) => (c === '\n' ? ' ' : `#${c.charCodeAt(0)};`));
const VALUE_TOKEN = /^(#[0-9a-f]{3,8}|[+-]?(\d+(\.\d+)?|\.\d+)|[a-z_][\w-]*)$/i;
const valueText = (value: string) =>
  /^rgba?\([\d.,\s]+\)$/i.test(value) || value.split(' ').every((token) => VALUE_TOKEN.test(token) && !KEYWORD.test(token))
    ? value
    : `"${value}"`;

export function freeId(used: Set<string>, candidates: (n: number) => string): string {
  for (let n = 0; ; n++) {
    const id = candidates(n);
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
  }
}

const usedIds = (d: Drawing) =>
  new Set([
    ...d.circles.map((c) => c.id),
    ...d.texts.flatMap((t) => (t.id === undefined ? [] : [t.id])),
    ...Object.values(d.styles).flatMap(({ targets }) => (targets.length === 1 ? targets : [])),
  ]);

export function toMermaid(d: Drawing): string {
  const used = usedIds(d);
  const lines = ['venn-beta'];
  if (d.title.trim()) lines.push(`  title ${titleText(d.title.trim())}`);

  const visible = new Map(regions(d).map((r) => [key(r.sets), r]));
  const declared = new Set(declaredKeys(d));
  const order = new Map(d.circles.map((c, i) => [c.id, i]));
  for (const k of declared) {
    if (visible.has(k)) continue;
    const sets = (JSON.parse(k) as string[]).sort((a, b) => order.get(a)! - order.get(b)!);
    visible.set(k, { sets, circles: d.circles.filter((c) => sets.includes(c.id)), area: 0 });
  }

  const shown = new Set(visible.keys());
  const textsIn = Map.groupBy(
    d.texts.filter((t) => t.label.trim() !== ''),
    (t) => key(declared.has(key(t.sets)) ? t.sets : textRegion(d, t.sets, shown)),
  );
  const emitted = new Set<string>();
  for (const [k, region] of [...visible].sort(([, a], [, b]) => a.sets.length - b.sets.length)) {
    const single = region.sets.length === 1 ? region.circles[0] : undefined;
    const texts = textsIn.get(k) ?? [];
    const fixed = region.circles.every((c) => unmoved(d, c));
    if (fixed && !declared.has(k) && texts.length === 0 && !d.styles[k]) continue;
    emitted.add(k);

    const title = single ? undefined : texts.find((t) => t.id === undefined);
    const label = single ? single.label : title?.label;
    const sameSize = single ? d.origin.circles[single.id]?.r === single.r : fixed;
    const size = (sameSize ? d.origin.sizes[k] : undefined) ?? Number((region.area * d.unit).toPrecision(3));
    const isDefault = size === 10 / region.sets.length ** 2;
    lines.push(
      `  ${single ? 'set' : 'union'} ${idsText(region.sets)}` +
        (label === undefined ? '' : labelText(label)) +
        (isDefault ? '' : `:${size}`),
    );
    for (const t of texts) {
      if (t === title) continue;
      const id = t.id ?? freeId(used, (n) => `t${n + 1}`);
      emitted.add(key([id]));
      lines.push(`    text ${idText(id)}${t.label === id ? '' : labelText(t.label)}`);
    }
  }

  for (const [k, { targets, props }] of Object.entries(d.styles)) {
    const fields = Object.entries(props).map(([name, value]) => `${name}:${valueText(value)}`);
    if (emitted.has(k) && fields.length > 0) lines.push(`  style ${idsText(targets)} ${fields.join(', ')}`);
  }
  return d.head + lines.join('\n');
}

const decode = (text: string) =>
  text.replace(/ﬂ°°(\d+)¶ß/g, '#$1;').replace(/ﬂ°(\w+)¶ß/g, '#$1;').replace(/#(quot|34);/g, '"');
const decodeTitle = (text: string) =>
  decode(text).trim().replace(/^"(.*)"$/, '$1').replace(/#(35|59);/g, (_, code) => String.fromCharCode(Number(code)));

/** The two Pele functions that this plugin calls. Obsidian exposes Pele as `window.pele`. */
export interface Pele {
  parse(source: string): object;
  render(source: string): { svg: string };
}

/** Throws if the source has a syntax error. */
export function openMermaid(source: string, pele: Pele): Drawing {
  const parts = splitSource(source);
  if (!parts) throw new Error('This is not a Mermaid Venn diagram.');
  const parsed = pele.parse(parts.body) as VennModel;
  const drawn = drawnCircles(pele.render(parts.body).svg);
  if (key(drawn.map((c) => c.id)) !== key([...new Set(parsed.subsets.flatMap((s) => s.sets))])) {
    throw new Error('The editor cannot match the drawn circles to the sets in the code.');
  }
  if (drawn.length > MAX_CIRCLES) throw new Error(`The editor supports up to ${MAX_CIRCLES} sets.`);
  return fromMermaid(parts.head, parts.body, parsed, drawn);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

function drawnCircles(svg: string): Circle[] {
  return [...svg.matchAll(/<circle class="pele-venn-set"([^>]*)>/g)].map(([, attrs = '']) => {
    const attr = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(attrs)?.[1] ?? '';
    return {
      id: attr('data-id').replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name]!),
      x: Number(attr('cx')),
      y: Number(attr('cy')),
      r: Number(attr('r')),
    };
  });
}

/** Directives and comments in the body. Mermaid allows a comment after a statement, but not inside a title. */
function bodyNotes(body: string): string[] {
  const directives = body.match(/%%\{[\s\S]*?\}%%/g) ?? [];
  const comments = body
    .replace(/%%\{[\s\S]*?\}%%/g, '')
    .split('\n')
    .flatMap((line) => {
      if (/^\s*title\s/i.test(line)) return [];
      const start = line.replace(/"[^"]*"|\[[^\]"]*\]/g, (text) => ' '.repeat(text.length)).indexOf('%%');
      return start < 0 ? [] : [line.slice(start).trim()];
    });
  return [...directives, ...comments.filter((comment) => /[^%\s]/.test(comment))];
}

function fromMermaid(head: string, body: string, parsed: VennModel, drawn: Circle[]): Drawing {
  const d: Drawing = {
    head: head + bodyNotes(body).map((note) => note + '\n').join(''),
    title: decodeTitle(parsed.title ?? ''),
    circles: [],
    texts: [],
    styles: {},
    unit: 0.01,
    origin: { circles: {}, sizes: {} },
  };

  const labels: Record<string, string> = {};
  const setsOf: Record<string, string[]> = {};
  for (const { sets, size, label } of parsed.subsets) {
    const k = key(sets);
    d.origin.sizes[k] = size;
    setsOf[k] = sets;
    if (label === undefined) delete labels[k];
    else labels[k] = decode(label);
  }

  if (drawn.length > 0) {
    const left = Math.min(...drawn.map((c) => c.x - c.r));
    const right = Math.max(...drawn.map((c) => c.x + c.r));
    const top = Math.min(...drawn.map((c) => c.y - c.r));
    const bottom = Math.max(...drawn.map((c) => c.y + c.r));
    const largest = drawn.reduce((a, b) => (b.r > a.r ? b : a));
    const scale = Math.min(
      DEFAULT_RADIUS / largest.r,
      (CANVAS.width - 80) / (right - left),
      (CANVAS.height - 80) / (bottom - top),
    );
    d.circles = drawn.map((c) => ({
      id: c.id,
      label: labels[key([c.id])],
      x: CANVAS.width / 2 + (c.x - (left + right) / 2) * scale,
      y: CANVAS.height / 2 + (c.y - (top + bottom) / 2) * scale,
      r: c.r * scale,
    }));
    d.unit = (d.origin.sizes[key([largest.id])] ?? 10) / (Math.PI * (largest.r * scale) ** 2);
    d.origin.circles = Object.fromEntries(d.circles.map((c) => [c.id, { ...c }]));
  }

  for (const [k, sets] of Object.entries(setsOf)) {
    if (sets.length > 1 && labels[k]) d.texts.push({ sets, label: labels[k] });
  }
  for (const { sets, id, label } of parsed.textNodes) {
    d.texts.push({ sets, id, label: label === undefined ? id : decode(label) });
  }
  for (const { targets, styles } of parsed.styles) {
    const style = (d.styles[key(targets)] ??= { targets, props: {} });
    Object.assign(style.props, Object.fromEntries(styles));
  }
  return d;
}

export const TEMPLATES = {
  two: [[-65, 0, 110], [65, 0, 110]],
  three: [[-65, -50, 110], [65, -50, 110], [0, 62, 110]],
  subset: [[0, 0, 160], [35, 25, 75]],
} satisfies Record<string, [number, number, number][]>;

export function fromTemplate(name: keyof typeof TEMPLATES): Drawing {
  const d: Drawing = {
    head: '',
    title: '',
    circles: [],
    texts: [],
    styles: {},
    unit: 100 / (Math.PI * DEFAULT_RADIUS ** 2),
    origin: { circles: {}, sizes: {} },
  };
  for (const [x, y, r] of TEMPLATES[name]) addCircle(d, { x: CANVAS.width / 2 + x!, y: CANVAS.height / 2 + y! }, r);
  return d;
}

export function addCircle(d: Drawing, at: Point, r = DEFAULT_RADIUS): Circle {
  const id = freeId(usedIds(d), (n) => (n < 26 ? String.fromCharCode(65 + n) : `Set${n + 1}`));
  const circle = { id, x: at.x, y: at.y, r };
  d.circles.push(circle);
  return circle;
}

/** Removes a circle. Its texts stay in the sets that remain, or in the circles around it. */
export function removeCircle(d: Drawing, id: string): void {
  settleTexts(d, [id]);
  const removed = d.circles.find((c) => c.id === id)!;
  d.circles = d.circles.filter((c) => c !== removed);
  const around = d.circles.filter((c) => encloses(c, removed)).map((c) => c.id);
  d.texts = d.texts
    .map((t) => {
      if (!t.sets.includes(id)) return t;
      const rest = t.sets.filter((s) => s !== id);
      return { ...t, sets: textRegion(d, rest.length > 0 ? rest : around) };
    })
    .filter((t) => t.sets.length > 0);
  for (const [k, style] of Object.entries(d.styles)) if (style.targets.includes(id)) delete d.styles[k];
}
