import { type Editor, loadMermaid, type MarkdownPostProcessorContext, MarkdownView, Notice, Plugin, setIcon, setTooltip, type TFile } from 'obsidian';
import { type Block, findDrawnBlock, findPart, findVennBlock, isInCodeBlock, quoteEnd, splitSource } from './block.ts';
import { VennModal } from './editor.ts';
import { fromTemplate, openMermaid, type Pele } from './venn.ts';

const bodyLines = (block: Block, source: string) => source.split('\n').map((line) => (block.prefix + line).trimEnd());

const NOT_FOUND = 'The code of this diagram was not found. Put the cursor in its code block and run "Insert or edit Venn diagram".';

export default class MermaidVennEditor extends Plugin {
  override onload(): void {
    this.addCommand({
      id: 'insert-or-edit',
      name: 'Insert or edit Venn diagram',
      icon: 'blend',
      editorCallback: (editor) => this.openAtCursor(editor),
    });
    this.addRibbonIcon('blend', 'Insert or edit Venn diagram', () => {
      const editor = this.app.workspace.activeEditor?.editor;
      if (editor) this.openAtCursor(editor);
      else new Notice('Open a note in editing view first.');
    });
    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor) => {
        const isEdit = this.blockAt(editor, editor.getCursor().line) !== undefined;
        menu.addItem((item) =>
          item
            .setTitle(isEdit ? 'Edit Venn diagram' : 'Insert Venn diagram')
            .setIcon('blend')
            .onClick(() => this.openAtCursor(editor)),
        );
      }),
    );
    const onDoubleClick = (e: MouseEvent) => this.openRendered(e);
    const listen = (doc: Document) => this.registerDomEvent(doc, 'dblclick', onDoubleClick, { capture: true });
    listen(document);
    this.app.workspace.iterateAllLeaves((leaf) => listen(leaf.view.containerEl.doc));
    this.registerEvent(this.app.workspace.on('window-open', (popout) => listen(popout.doc)));
    this.registerMarkdownPostProcessor((el, ctx) => this.addButtons(el, ctx));
  }

  private addButtons(el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    const file = this.app.vault.getFileByPath(ctx.sourcePath);
    if (!file) return;
    const diagrams = el.findAll('code.language-mermaid, .mermaid');
    const inLiveCallout = el.parentElement?.hasClass('cm-callout');
    diagrams.forEach((diagram, index) => {
      const find = () => {
        const info = ctx.getSectionInfo(el);
        const block = info && findDrawnBlock(info.text.split('\n'), info.lineStart, info.lineEnd, index, diagrams.length);
        return block ? { block, text: info.text } : undefined;
      };
      if (inLiveCallout ? !splitSource(diagram.textContent) : !find()) return;
      const box = createDiv('venn-block');
      const drawing = diagram.closest('pre') ?? diagram;
      drawing.replaceWith(box);
      box.append(drawing);
      const button = box.createEl('button', { cls: 'venn-edit-button clickable-icon' });
      setIcon(button, 'blend');
      setTooltip(button, 'Edit Venn diagram');
      button.addEventListener('click', (e) => {
        e.stopPropagation(); // A click that reaches a Live Preview callout turns it into source.
        if (inLiveCallout) return this.openInCallout(el, index, diagrams.length);
        const found = find();
        if (found) void this.openInFile(file, found.block, found.text);
        else new Notice(NOT_FOUND);
      });
    });
  }

  private blockAt(editor: Editor, line: number): Block | undefined {
    return findVennBlock(editor.getValue().split('\n'), line);
  }

  /** The active editor and its line that shows `widget`. */
  private locate(widget: Element): { editor: Editor; line: number } | undefined {
    const editor = this.app.workspace.activeEditor?.editor;
    const cm = (editor as { cm?: { dom: HTMLElement; posAtDOM(node: Node): number } } | undefined)?.cm;
    if (!editor || !cm?.dom.contains(widget)) return undefined;
    return { editor, line: editor.offsetToPos(cm.posAtDOM(widget)).line };
  }

  private openRendered(e: MouseEvent): void {
    const widget = (e.target as Element).closest('.cm-lang-mermaid');
    if (!widget?.querySelector('.pele-venn')) return;
    const at = this.locate(widget);
    if (!at) return;
    e.preventDefault();
    e.stopPropagation();
    void this.openInEditor(at.editor, at.line);
  }

  /** Opens a diagram in a Live Preview callout, where Obsidian does not tell which lines a diagram comes from. */
  private openInCallout(callout: HTMLElement, index: number, count: number): void {
    const at = this.locate(callout);
    if (!at) return;
    const lines = at.editor.getValue().split('\n');
    const block = findDrawnBlock(lines, at.line, quoteEnd(lines, at.line), index, count);
    if (block) void this.openInEditor(at.editor, block.from);
    else new Notice(NOT_FOUND);
  }

  private openAtCursor(editor: Editor): void {
    void this.openInEditor(editor, editor.getCursor().line);
  }

  private async openInEditor(editor: Editor, line: number): Promise<void> {
    const block = this.blockAt(editor, line);
    if (block) {
      const original = editor.getRange({ line: block.from, ch: 0 }, { line: block.to, ch: 0 });
      return this.open(block.source, async (source) => {
        if (editor.getRange({ line: block.from, ch: 0 }, { line: block.to, ch: 0 }) !== original) {
          throw new Error('The note changed while the editor was open.');
        }
        const text = bodyLines(block, source).join('\n') + '\n';
        editor.replaceRange(text, { line: block.from + 1, ch: 0 }, { line: block.to, ch: 0 });
      });
    }
    if (isInCodeBlock(editor.getValue().split('\n'), editor.getCursor('to'))) {
      new Notice('Move the cursor out of the code block to insert a Venn diagram.');
      return;
    }
    return this.open(undefined, async (source) => {
      const cursor = editor.getCursor('to');
      const before = editor.getLine(cursor.line).slice(0, cursor.ch);
      const after = editor.getLine(cursor.line).slice(cursor.ch);
      const text = `${before.trim() ? '\n\n' : ''}\`\`\`mermaid\n${source}\n\`\`\`\n${after.trim() ? '\n' : ''}`;
      editor.replaceRange(text, cursor);
      editor.setCursor(editor.offsetToPos(editor.posToOffset(cursor) + text.length));
    });
  }

  /** Opens a block of `text`, which is the whole file, or a part of it if a note embeds a heading or a block. */
  private async openInFile(file: TFile, block: Block, text: string): Promise<void> {
    for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
      if (!(view instanceof MarkdownView) || view.file !== file) continue;
      // A save writes LF line ends, so it must not touch a CRLF note without edits.
      const saved = (await this.app.vault.read(file)).replaceAll('\r\n', '\n');
      if (view.getViewData().replaceAll('\r\n', '\n') !== saved) await view.save();
    }
    const offset = findPart(await this.app.vault.read(file), text);
    if (offset === undefined) {
      new Notice(NOT_FOUND);
      return;
    }
    const from = offset + block.from;
    return this.open(block.source, async (source) => {
      await this.app.vault.process(file, (data) => {
        const lines = data.split('\n');
        const now = findVennBlock(lines, from);
        if (now?.from !== from || now.source !== block.source) {
          throw new Error('The note changed while the editor was open.');
        }
        const end = lines[now.from]!.endsWith('\r') ? '\r' : '';
        lines.splice(now.from + 1, now.to - now.from - 1, ...bodyLines(now, source).map((line) => line + end));
        return lines.join('\n');
      });
    });
  }

  private async open(source: string | undefined, save: (source: string) => Promise<void>): Promise<void> {
    await loadMermaid();
    const { pele } = window as unknown as { pele?: Pele };
    if (!pele) {
      new Notice('This version of Obsidian does not include the Pele diagram renderer.');
      return;
    }
    try {
      const drawing = source === undefined ? fromTemplate('two') : openMermaid(source, pele);
      new VennModal(this.app, pele, drawing, source === undefined, save).open();
    } catch (error) {
      new Notice(`The Venn diagram did not open. ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
