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
  /** While `r` equals this, the set keeps the size that the source declared. */
  declaredRadius?: number;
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
/** An overlap share above this counts as a set that lies inside the others. */
const WHOLE = 0.999;
/** Pele never draws a circle below this share of the largest radius. */
const MIN_RATIO = 0.3;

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

/** How much of the smallest circle lies inside all the others. */
const overlapShare = (circles: Circle[]) => commonArea(circles) / (Math.PI * Math.min(...circles.map((c) => c.r)) ** 2);

const unmoved = (d: Drawing, c: Circle) => {
  const o = d.origin.circles[c.id];
  return o !== undefined && o.x === c.x && o.y === c.y && c.r === c.declaredRadius;
};

/** Whether Pele draws the set at another radius than in the source, although the user did not touch it. */
const isRescaled = (d: Drawing, c: Circle) => unmoved(d, c) && c.r !== d.origin.circles[c.id]!.r;

const declaredSize = (d: Drawing, c: Circle) => (c.r === c.declaredRadius ? d.origin.sizes[key([c.id])] : undefined);

/**
 * Gives every circle the radius that Pele will draw. A set that keeps its declared size follows the largest circle.
 * Returns whether a radius changed.
 */
function fitRadii(d: Drawing): boolean {
  const own = d.circles.map((c) => {
    const size = declaredSize(d, c);
    return size === undefined ? c.r : Math.sqrt(Math.max(0, size) / (Math.PI * d.unit));
  });
  const least = MIN_RATIO * Math.max(...own);
  if (least <= 0) return false;
  const before = d.circles.map((c) => c.r);
  d.circles.forEach((c, i) => {
    const r = Math.max(own[i]!, least);
    if (c.r === c.declaredRadius) c.declaredRadius = r;
    c.r = r;
  });
  return d.circles.some((c, i) => c.r !== before[i]);
}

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

/** The sets of the smallest region that contains the point. An overlap too thin to be a region does not count. */
export function setsAt(d: Drawing, p: Point): string[] {
  const inside = (c: Circle) => Math.hypot(p.x - c.x, p.y - c.y) <= c.r;
  return regions(d).findLast((region) => region.circles.every(inside))?.sets ?? [];
}

/** The roomiest point of a region. It avoids the other circles when there is enough room. */
export function spot(d: Drawing, region: Region): Point {
  const outside = d.circles.filter((c) => !region.circles.includes(c));
  const small = region.circles.reduce((a, b) => (b.r < a.r ? b : a));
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
  const keys = new Set([...visible.map((r) => key(r.sets)), ...declaredKeys(d)]);
  return d.texts.filter((t) => t.label.trim() !== '' && !keys.has(key(t.sets)));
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
const round = (size: number) => Number(size.toPrecision(3));
/** Mermaid has no exponents, which JavaScript uses below 1e-6. */
const sizeText = (size: number) => (size < 1e-6 ? size.toFixed(20).replace(/\.?0+$/, '') : String(size));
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

  const sizes = new Map(d.circles.map((c) => [c.id, declaredSize(d, c) ?? round(Math.PI * c.r ** 2 * d.unit)]));
  // Pele enlarges a small set but not its `union`. A `union` below this size, rounded up, cannot hold a whole set.
  const least = round(MIN_RATIO ** 2 * Math.max(...sizes.values()) * 1.005);

  const emitted = new Set<string>();
  for (const [k, region] of [...visible].sort(([, a], [, b]) => a.sets.length - b.sets.length)) {
    const single = region.sets.length === 1 ? region.circles[0] : undefined;
    const texts = d.texts.filter((t) => key(t.sets) === k && t.label.trim() !== '');
    const untouched = region.circles.every((c) => unmoved(d, c));
    if (untouched && !declared.has(k) && texts.length === 0 && !d.styles[k]) continue;
    emitted.add(k);

    const title = single ? undefined : texts.find((t) => t.id === undefined);
    const label = single ? single.label : title?.label;
    const rescaled = untouched && region.circles.some((c) => isRescaled(d, c));
    const share = overlapShare(rescaled ? region.circles.map((c) => d.origin.circles[c.id]!) : region.circles);
    const smallest = Math.min(...region.sets.map((id) => sizes.get(id)!));
    // A declared overlap is a real quantity, unless it held a whole set or is larger than one. Then only its share matters.
    const keepsShare = rescaled && (share > WHOLE || d.origin.sizes[k]! > smallest);
    const kept = single ? declaredSize(d, single) : untouched && !keepsShare ? d.origin.sizes[k] : undefined;
    const drawn = Math.max(least, smallest);
    const size = kept ?? (share > WHOLE ? drawn : round(share * drawn));
    const isDefault = size === 10 / region.sets.length ** 2;
    lines.push(
      `  ${single ? 'set' : 'union'} ${idsText(region.sets)}` +
        (label === undefined ? '' : labelText(label)) +
        (isDefault ? '' : `:${sizeText(size)}`),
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
    d.unit = (Math.max(0, d.origin.sizes[key([largest.id])]!) || 10) / (Math.PI * (largest.r * scale) ** 2);
    for (const c of d.circles) c.declaredRadius = c.r;
    fitRadii(d);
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
  fitRadii(d);
  return circle;
}

export function resizeCircle(d: Drawing, id: string, r: number): void {
  d.circles.find((c) => c.id === id)!.r = r;
  fitRadii(d);
}

/** Gives the circles the positions and radii that the note shows. */
function layOut(d: Drawing, pele: Pele): void {
  const { circles, unit, origin } = openMermaid(toMermaid(d), pele);
  Object.assign(d, { circles, unit, origin });
}

/**
 * Makes the overlaps on the canvas the declared ones. Call this before you add, resize, or remove a circle. That can
 * rescale other circles, and only declared overlaps keep their size then. Without a declared set, no circle shrinks.
 */
export function commit(d: Drawing, pele: Pele): void {
  if (d.circles.every((c) => declaredSize(d, c) === undefined)) return;
  const { sizes } = openMermaid(toMermaid(d), pele).origin;
  for (const c of d.circles) c.declaredRadius = c.r;
  d.origin = { circles: Object.fromEntries(d.circles.map((c) => [c.id, { ...c }])), sizes };
}

/**
 * Call this after a circle was added or resized. If Pele then draws small sets at another radius, and that affects
 * an overlap that the user did not touch, the centers on the canvas are out of date.
 */
export function settle(d: Drawing, pele: Pele): void {
  const overlaps = new Set([...regions(d).map((r) => key(r.sets)), ...declaredKeys(d)]);
  const isStale = d.circles.some(
    (a) => isRescaled(d, a) && d.circles.some((b) => b !== a && unmoved(d, b) && overlaps.has(key([a.id, b.id]))),
  );
  if (isStale) layOut(d, pele);
}

/** Removes a circle. Its texts stay in the sets that remain. */
export function removeCircle(d: Drawing, id: string): void {
  d.circles = d.circles.filter((c) => c.id !== id);
  d.texts = d.texts
    .map((t) => ({ ...t, sets: t.sets.filter((s) => s !== id) }))
    .filter((t) => t.sets.length > 0);
  for (const [k, style] of Object.entries(d.styles)) if (style.targets.includes(id)) delete d.styles[k];
}

/** Removes a circle, and lays the others out again if Pele then draws them at another radius. */
export function deleteCircle(d: Drawing, id: string, pele: Pele): void {
  commit(d, pele);
  removeCircle(d, id);
  if (fitRadii(d)) layOut(d, pele);
}
