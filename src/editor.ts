import { type App, Modal, Notice, sanitizeHTMLToDom, setIcon } from 'obsidian';
import {
  addCircle, CANVAS, type Circle, contains, type Drawing, fromTemplate, key, MAX_CIRCLES, type Pele, type Point,
  type Region, regions, removeCircle, setsAt, settleTexts, shownKeys, spot, strayTexts, TEMPLATES, textRegion, toMermaid,
} from './venn.ts';

type Tool = 'select' | 'circle' | 'text';

type Selection =
  | { kind: 'none' }
  | { kind: 'circle'; id: string }
  | { kind: 'overlap'; sets: string[] }
  | { kind: 'text'; index: number };

type Drag =
  | { kind: 'draw'; start: Point; end: Point }
  | { kind: 'move'; id: string; grab: Point; start: Point; click: Selection; moved: boolean }
  | { kind: 'resize'; id: string; grab: number; moved: boolean }
  | { kind: 'text'; index: number; at: Point; start: Point; moved: boolean };

const TOOLS: Record<Tool, { icon: string; name: string; shortcut: string; hint: string }> = {
  select: { icon: 'mouse-pointer-2', name: 'Select', shortcut: 'v', hint: 'Drag a circle to move it. Drag its handle to resize it. Click an overlap to select it.' },
  circle: { icon: 'circle', name: 'Circle', shortcut: 'c', hint: 'Click or drag on the canvas to add a set.' },
  text: { icon: 'type', name: 'Text', shortcut: 't', hint: 'Click a set or an overlap to add text to it.' },
};

const TEMPLATE_NAMES: Record<keyof typeof TEMPLATES, string> = { two: '2 sets', three: '3 sets', subset: 'Subset' };

const DRAG_THRESHOLD = 4;
const MIN_RADIUS = 20;
const LINE = 22;

let clipId = 0;

export class VennModal extends Modal {
  private drawing: Drawing;
  private readonly pele: Pele;
  private readonly isNew: boolean;
  private readonly save: (source: string) => Promise<void>;

  private tool: Tool = 'select';
  private selected: Selection = { kind: 'none' };
  private drag: Drag | undefined;
  /** The pointer that drags. A touch captures its pointer by itself, so the capture alone does not tell fingers apart. */
  private pointer: number | undefined;
  private undoStack: Drawing[] = [];
  private redoStack: Drawing[] = [];
  private savedSource: string;
  private warnedSource: string | undefined;
  private composing = false;

  private svg!: SVGSVGElement;
  private toolbar!: HTMLElement;
  private hint!: HTMLElement;
  private panel!: HTMLElement;
  private preview!: HTMLElement;
  private code!: HTMLElement;

  constructor(app: App, pele: Pele, drawing: Drawing, isNew: boolean, save: (source: string) => Promise<void>) {
    super(app);
    this.pele = pele;
    this.drawing = drawing;
    this.isNew = isNew;
    this.save = save;
    this.savedSource = toMermaid(drawing);
  }

  override onOpen(): void {
    this.modalEl.addClass('venn-editor-modal');
    this.setTitle(this.isNew ? 'Insert Venn diagram' : 'Edit Venn diagram');
    const root = this.contentEl.createDiv('venn-editor');
    this.toolbar = root.createDiv({ cls: 'venn-toolbar', attr: { role: 'toolbar', 'aria-label': 'Venn diagram tools' } });

    const canvas = root.createDiv('venn-canvas');
    this.svg = canvas.createSvg('svg', {
      attr: { viewBox: `0 0 ${CANVAS.width} ${CANVAS.height}`, tabindex: '0', role: 'group', 'aria-label': 'Venn diagram canvas' },
    });
    this.hint = canvas.createDiv({ cls: 'venn-hint', attr: { role: 'status' } });
    this.svg.addEventListener('pointerdown', (e) => this.onDown(e));
    this.svg.addEventListener('pointermove', (e) => this.onMove(e));
    this.svg.addEventListener('pointerup', (e) => e.pointerId === this.pointer && this.onUp());
    this.svg.addEventListener('pointercancel', (e) => e.pointerId === this.pointer && this.cancelDrag());
    this.svg.addEventListener('dblclick', () => this.focusField());

    const side = root.createDiv('venn-side');
    this.panel = side.createDiv('venn-panel');
    side.createEl('h4', { text: 'Result in the note' });
    this.preview = side.createDiv('venn-preview mermaid');
    const details = side.createEl('details');
    details.createEl('summary', { text: 'Mermaid code' });
    this.code = details.createEl('pre').createEl('code');

    const footer = root.createDiv('venn-footer');
    footer.createEl('button', { text: 'Cancel' }).addEventListener('click', () => this.close());
    footer
      .createEl('button', { text: this.isNew ? 'Insert' : 'Save', cls: 'mod-cta' })
      .addEventListener('click', () => void this.submit());

    this.scope.register(['Mod'], 'z', () => this.undo());
    this.scope.register(['Mod', 'Shift'], 'z', () => this.redo());
    this.scope.register(['Mod'], 'Enter', () => void this.submit());
    this.modalEl.addEventListener('keydown', (e) => this.onKey(e));
    this.modalEl.addEventListener('compositionstart', () => (this.composing = true));
    this.modalEl.addEventListener('compositionend', () => (this.composing = false));

    this.refresh();
  }

  override open(): void {
    super.open();
    this.svg.focus();
  }

  override close(): void {
    if (this.composing) return;
    const source = toMermaid(this.drawing);
    if (source !== this.savedSource && source !== this.warnedSource) {
      this.warnedSource = source;
      new Notice('You have unsaved changes. Close again to discard them.');
      return;
    }
    super.close();
  }

  override onClose(): void {
    this.contentEl.empty();
  }

  private async submit(): Promise<void> {
    if (this.composing) return;
    if (strayTexts(this.drawing).length > 0) {
      new Notice('Some text is outside every region. Drag the red text into a region, or delete it.');
      return;
    }
    const source = toMermaid(this.drawing);
    try {
      this.pele.parse(source);
      await this.save(source);
    } catch (error) {
      new Notice(`The diagram was not saved. ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    this.savedSource = source;
    this.close();
  }

  // #region History

  private checkpoint(): void {
    this.undoStack.push(structuredClone(this.drawing));
    this.redoStack = [];
  }

  private undo = () => this.travel(this.undoStack, this.redoStack);
  private redo = () => this.travel(this.redoStack, this.undoStack);

  private travel(from: Drawing[], to: Drawing[]): false {
    const target = this.drag || this.composing ? undefined : from.pop();
    if (target) {
      to.push(this.drawing);
      this.drawing = target;
      this.selected = { kind: 'none' };
      this.refresh();
    }
    return false;
  }

  private change(edit: () => void): void {
    this.checkpoint();
    edit();
    this.refresh();
  }

  // #endregion
  // #region Pointer and keyboard

  private point(e: PointerEvent): Point {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(this.svg.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  }

  private circle(id: string): Circle {
    return this.drawing.circles.find((c) => c.id === id)!;
  }

  private onDown(e: PointerEvent): void {
    if (e.button !== 0 || this.drag) return;
    const p = this.point(e);
    const target = e.target as Element;
    const sets = setsAt(this.drawing, p);
    this.svg.focus();
    e.preventDefault();

    if (this.tool === 'text') {
      if (sets.length === 0) new Notice('Click inside a set.');
      else this.addText(sets);
      return;
    }
    if (this.tool === 'circle') {
      if (this.hasRoom()) this.drag = { kind: 'draw', start: p, end: p };
    } else if (target.closest('.venn-handle') && this.selected.kind === 'circle') {
      const c = this.circle(this.selected.id);
      this.drag = { kind: 'resize', id: c.id, grab: c.r - Math.hypot(p.x - c.x, p.y - c.y), moved: false };
    } else if (target.closest('[data-text]')) {
      const index = Number(target.closest('[data-text]')!.getAttribute('data-text'));
      this.drag = { kind: 'text', index, at: p, start: p, moved: false };
      this.selected = { kind: 'text', index };
    } else if (sets.length > 0) {
      const selected = this.selected.kind === 'circle' ? this.circle(this.selected.id) : undefined;
      const c =
        selected && contains(selected, p)
          ? selected
          : sets
              .map((id) => this.circle(id))
              .reduce((a, b) => (Math.hypot(b.x - p.x, b.y - p.y) / b.r < Math.hypot(a.x - p.x, a.y - p.y) / a.r ? b : a));
      const click: Selection = sets.length === 1 ? { kind: 'circle', id: sets[0]! } : { kind: 'overlap', sets };
      this.drag = { kind: 'move', id: c.id, grab: { x: p.x - c.x, y: p.y - c.y }, start: p, click, moved: false };
    } else {
      this.selected = { kind: 'none' };
    }
    if (this.drag) {
      this.pointer = e.pointerId;
      this.svg.setPointerCapture(e.pointerId);
    }
    this.refresh();
  }

  private onMove(e: PointerEvent): void {
    const drag = this.drag;
    if (!drag || e.pointerId !== this.pointer) return;
    const p = this.point(e);
    const clamped = { x: Math.min(CANVAS.width, Math.max(0, p.x)), y: Math.min(CANVAS.height, Math.max(0, p.y)) };
    if (drag.kind === 'draw') {
      drag.end = clamped;
    } else {
      if (!drag.moved) {
        if (drag.kind !== 'resize' && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < DRAG_THRESHOLD) return;
        if (drag.kind !== 'text') {
          this.checkpoint();
          settleTexts(this.drawing, [drag.id]);
        }
        if (drag.kind === 'move') this.selected = { kind: 'circle', id: drag.id };
        drag.moved = true;
      }
      if (drag.kind === 'text') {
        drag.at = clamped;
      } else {
        const c = this.circle(drag.id);
        if (drag.kind === 'move') this.place(c, p.x - drag.grab.x, p.y - drag.grab.y);
        else c.r = Math.max(MIN_RADIUS, Math.hypot(clamped.x - c.x, clamped.y - c.y) + drag.grab);
      }
    }
    this.refresh();
  }

  private place(c: Circle, x: number, y: number): void {
    c.x = Math.min(CANVAS.width, Math.max(0, x));
    c.y = Math.min(CANVAS.height, Math.max(0, y));
  }

  private onUp(): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = undefined;
    if (drag.kind === 'draw') {
      const { start, end } = drag;
      const r = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) / 2;
      const center = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
      this.checkpoint();
      const c = r < DRAG_THRESHOLD ? addCircle(this.drawing, start) : addCircle(this.drawing, center, Math.max(MIN_RADIUS, r));
      this.selected = { kind: 'circle', id: c.id };
      this.tool = 'select';
      this.refresh();
      this.focusField();
      return;
    }
    if (drag.kind === 'move' && !drag.moved) this.selected = drag.click;
    if (drag.kind === 'text' && drag.moved) {
      const sets = setsAt(this.drawing, drag.at);
      if (sets.length > 0) {
        this.change(() => {
          settleTexts(this.drawing, sets);
          this.drawing.texts[drag.index]!.sets = sets;
        });
      } else new Notice('Text must be inside a set.');
    }
    this.refresh();
  }

  private cancelDrag(): void {
    const drag = this.drag;
    this.drag = undefined;
    if (drag && (drag.kind === 'move' || drag.kind === 'resize') && drag.moved) this.drawing = this.undoStack.pop()!;
    this.refresh();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.target !== this.svg || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const tool = (Object.keys(TOOLS) as Tool[]).find((t) => TOOLS[t].shortcut === e.key.toLowerCase());
    const step = e.shiftKey ? 20 : 4;
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    const arrow = arrows[e.key];
    if (tool) this.setTool(tool);
    else if (e.key === 'Delete' || e.key === 'Backspace') this.deleteSelection();
    else if (e.key === 'Enter') this.focusField();
    else if (arrow && this.selected.kind === 'circle' && !this.drag) {
      const c = this.circle(this.selected.id);
      this.change(() => {
        settleTexts(this.drawing, [c.id]);
        this.place(c, c.x + arrow[0], c.y + arrow[1]);
      });
    } else return;
    e.preventDefault();
  }

  // #endregion
  // #region Edits

  private setTool(tool: Tool): void {
    this.tool = tool;
    this.refresh();
  }

  private hasRoom(): boolean {
    if (this.drawing.circles.length < MAX_CIRCLES) return true;
    new Notice(`A diagram can have up to ${MAX_CIRCLES} sets.`);
    return false;
  }

  private addText(sets: string[]): void {
    this.change(() => {
      settleTexts(this.drawing, sets);
      this.drawing.texts.push({ sets: textRegion(this.drawing, sets), label: 'Text' });
      this.selected = { kind: 'text', index: this.drawing.texts.length - 1 };
      this.tool = 'select';
    });
    this.focusField();
  }

  private deleteSelection(): void {
    const selection = this.selected;
    if (this.drag || (selection.kind !== 'circle' && selection.kind !== 'text')) return;
    this.change(() => {
      if (selection.kind === 'circle') removeCircle(this.drawing, selection.id);
      else this.drawing.texts.splice(selection.index, 1);
      this.selected = { kind: 'none' };
    });
    this.svg.focus();
  }

  private focusField(): void {
    this.panel.querySelector<HTMLInputElement>('.venn-label-field')?.select();
  }

  // #endregion
  // #region Rendering

  private refresh(): void {
    const visible = regions(this.drawing);
    const selection = this.selected;
    if (selection.kind === 'overlap' && !visible.some((r) => key(r.sets) === key(selection.sets))) {
      this.selected = { kind: 'none' };
    }
    this.renderToolbar();
    this.renderCanvas(visible);
    if (!this.drag) this.renderPanel(visible);
    this.renderResult();
  }

  private button(icon: string, label: string, onClick: () => void, state: { pressed?: boolean; disabled?: boolean } = {}): void {
    const button = this.toolbar.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': label } });
    setIcon(button, icon);
    if (state.pressed !== undefined) button.setAttribute('aria-pressed', String(state.pressed));
    button.disabled = state.disabled ?? false;
    button.addEventListener('click', () => {
      onClick();
      if (!this.panel.contains(document.activeElement)) this.svg.focus();
    });
  }

  private renderToolbar(): void {
    this.toolbar.empty();
    for (const [tool, { icon, name, shortcut }] of Object.entries(TOOLS) as [Tool, (typeof TOOLS)[Tool]][]) {
      this.button(icon, `${name} (${shortcut.toUpperCase()})`, () => this.setTool(tool), { pressed: this.tool === tool });
    }
    this.toolbar.createDiv('venn-divider');
    this.button('undo-2', 'Undo', this.undo, { disabled: this.undoStack.length === 0 });
    this.button('redo-2', 'Redo', this.redo, { disabled: this.redoStack.length === 0 });
    const deletable = this.selected.kind === 'circle' || this.selected.kind === 'text';
    this.button('trash-2', 'Delete', () => this.deleteSelection(), { disabled: !deletable });
    this.toolbar.createDiv('venn-divider');
    this.toolbar.createSpan({ text: 'Start from', cls: 'venn-muted' });
    for (const name of Object.keys(TEMPLATES) as (keyof typeof TEMPLATES)[]) {
      this.toolbar.createEl('button', { text: TEMPLATE_NAMES[name] }).addEventListener('click', () => {
        this.change(() => {
          this.drawing = { ...fromTemplate(name), head: this.drawing.head, title: this.drawing.title };
          this.selected = { kind: 'none' };
        });
        this.svg.focus();
      });
    }
  }

  private fill(sets: string[]): string | undefined {
    return this.drawing.styles[key(sets)]?.props['fill'];
  }

  private renderCanvas(visible: Region[]): void {
    const { svg, drawing, selected: selection, drag } = this;
    svg.replaceChildren();
    svg.setAttribute('data-tool', this.tool);
    this.hint.setText(TOOLS[this.tool].hint);

    const defs = svg.createSvg('defs');
    const clips = new Map<string, string>();
    drawing.circles.forEach((c, i) => {
      const id = `venn-clip-${++clipId}`;
      clips.set(c.id, id);
      const circle = { cx: c.x, cy: c.y, r: c.r };
      defs.createSvg('clipPath', { attr: { id } }).createSvg('circle', { attr: circle });
      const shape = svg.createSvg('circle', { cls: 'venn-circle', attr: circle });
      shape.style.setProperty('--venn-color', this.fill([c.id]) ?? `var(--mermaid-color-${i + 1})`);
      shape.toggleClass('is-selected', selection.kind === 'circle' && selection.id === c.id);
    });

    const target = drag?.kind === 'text' && drag.moved ? key(setsAt(drawing, drag.at)) : undefined;
    for (const region of visible) {
      const k = key(region.sets);
      const fill = region.sets.length > 1 ? this.fill(region.sets) : undefined;
      const selected = selection.kind === 'overlap' && key(selection.sets) === k;
      const layers = [...(fill ? [{ cls: 'venn-overlap', fill }] : []), ...(selected || target === k ? [{ cls: 'venn-highlight', fill: '' }] : [])];
      for (const layer of layers) {
        let parent: SVGElement = svg;
        for (const id of region.sets) parent = parent.createSvg('g', { attr: { 'clip-path': `url(#${clips.get(id)})` } });
        const rect = parent.createSvg('rect', { cls: layer.cls, attr: { ...CANVAS } });
        if (layer.fill) rect.style.fill = layer.fill;
      }
    }

    const stray = strayTexts(drawing, visible);
    const shown = shownKeys(drawing, visible);
    const indexed = drawing.texts.map((text, index) => ({ text, index, region: key(textRegion(drawing, text.sets, shown)) }));
    const drawLines = (at: Point, lines: { content: string; index?: number; stray?: boolean }[]) =>
      lines.forEach((line, row) => {
        const held = drag?.kind === 'text' && drag.moved && drag.index === line.index;
        const y = at.y + (row - (lines.length - 1) / 2) * LINE;
        const text = svg.createSvg('text', { cls: 'venn-text', attr: { x: held ? drag.at.x : at.x, y: held ? drag.at.y : y } });
        text.textContent = line.content || '\u00a0';
        if (line.index === undefined) return text.addClass('venn-set-label');
        text.setAttribute('data-text', String(line.index));
        text.toggleClass('is-stray', line.stray ?? false);
        text.toggleClass('is-selected', selection.kind === 'text' && selection.index === line.index);
      });

    for (const region of visible) {
      const own = indexed.filter((t) => t.region === key(region.sets));
      const single = region.sets.length === 1 ? region.circles[0] : undefined;
      if (!single && own.length === 0) continue;
      drawLines(spot(drawing, region), [
        ...(single ? [{ content: single.label ?? single.id }] : []),
        ...own.map(({ text, index }) => ({ content: text.label, index })),
      ]);
    }
    const drawn = new Set(visible.map((r) => key(r.sets)));
    const undrawn = Map.groupBy(indexed.filter((t) => !drawn.has(t.region)), (t) => t.region);
    for (const own of undrawn.values()) {
      const around = drawing.circles.filter((c) => own[0]!.text.sets.includes(c.id));
      const at =
        around.length === 0
          ? { x: CANVAS.width / 2, y: LINE }
          : {
              x: around.reduce((sum, c) => sum + c.x, 0) / around.length,
              y: around.reduce((sum, c) => sum + c.y, 0) / around.length,
            };
      drawLines(at, own.map(({ text, index }) => ({ content: text.label, index, stray: stray.includes(text) })));
    }

    if (selection.kind === 'circle') {
      const c = this.circle(selection.id);
      const r = 9;
      const cx = Math.min(CANVAS.width - r, c.x + c.r * Math.SQRT1_2);
      const cy = Math.min(CANVAS.height - r, c.y + c.r * Math.SQRT1_2);
      svg.createSvg('circle', { cls: 'venn-handle', attr: { cx, cy, r } });
    }
    if (drag?.kind === 'draw') {
      const { start, end } = drag;
      const r = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) / 2;
      svg.createSvg('circle', { cls: 'venn-draft', attr: { cx: (start.x + end.x) / 2, cy: (start.y + end.y) / 2, r } });
    }
  }

  private name(sets: string[]): string {
    return sets.map((id) => this.circle(id).label || id).join(' ∩ ');
  }

  private renderPanel(visible: Region[]): void {
    const { panel, drawing, selected: selection } = this;
    panel.empty();
    this.field('Title', drawing.title, (value) => (drawing.title = value));

    const shown = shownKeys(drawing, visible);
    const options: { name: string; value: Selection }[] = [
      { name: 'Nothing', value: { kind: 'none' } },
      ...visible.filter(({ sets }) => key(textRegion(drawing, sets, shown)) === key(sets)).map(({ sets }): { name: string; value: Selection } => ({
        name: this.name(sets),
        value: sets.length === 1 ? { kind: 'circle', id: sets[0]! } : { kind: 'overlap', sets },
      })),
      ...drawing.texts.map((t, index) => ({ name: `Text: ${t.label}`, value: { kind: 'text' as const, index } })),
    ];
    const select = panel.createEl('label', { text: 'Selected' }).createEl('select', { cls: 'dropdown' });
    options.forEach(({ name, value }, i) => {
      select.createEl('option', { text: name, value: String(i) }).selected = JSON.stringify(value) === JSON.stringify(selection);
    });
    select.addEventListener('change', () => {
      this.selected = options[Number(select.value)]!.value;
      this.refresh();
      this.panel.querySelector('select')?.focus();
    });

    if (selection.kind === 'circle') {
      const c = this.circle(selection.id);
      this.field('Name', c.label ?? c.id, (value) => (c.label = value.trim() === '' || value === c.id ? undefined : value), true);
    } else if (selection.kind === 'text') {
      const text = drawing.texts[selection.index]!;
      this.field('Text', text.label, (value) => (text.label = value), true);
    }
    if (selection.kind === 'circle' || selection.kind === 'overlap') {
      const sets = selection.kind === 'circle' ? [selection.id] : selection.sets;
      const covering = visible.findLast((r) => this.fill(r.sets) && key(textRegion(drawing, r.sets, shown)) === key(sets));
      this.colorField(covering?.sets ?? sets);
      panel.createEl('button', { text: 'Add text here' }).addEventListener('click', () => this.addText(sets));
    }
  }

  private field(name: string, value: string, set: (value: string) => void, isLabel = false): void {
    const input = this.panel.createEl('label', { text: name }).createEl('input', { type: 'text', value });
    if (isLabel) input.addClass('venn-label-field');
    let edited = false;
    input.addEventListener('input', () => {
      if (!edited) this.checkpoint();
      edited = true;
      set(input.value);
      const visible = regions(this.drawing);
      this.renderToolbar();
      this.renderCanvas(visible);
      this.renderResult();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      this.svg.focus();
      this.refresh();
    });
  }

  private colorField(sets: string[]): void {
    const k = key(sets);
    const current = this.fill(sets);
    const row = this.panel.createEl('label', { text: 'Color' }).createDiv('venn-color');
    const input = row.createEl('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(current ?? '') ? current! : '#4c78a8' });
    input.addEventListener('change', () =>
      this.change(() => {
        (this.drawing.styles[k] ??= { targets: sets, props: {} }).props['fill'] = input.value;
      }),
    );
    if (!current) return;
    row.createEl('button', { text: 'Reset' }).addEventListener('click', () =>
      this.change(() => delete this.drawing.styles[k]!.props['fill']),
    );
  }

  private renderResult(): void {
    const source = toMermaid(this.drawing);
    this.code.setText(source);
    try {
      this.preview.replaceChildren(sanitizeHTMLToDom(this.pele.render(source).svg));
    } catch (error) {
      this.preview.setText(error instanceof Error ? error.message : String(error));
    }
  }

  // #endregion
}
