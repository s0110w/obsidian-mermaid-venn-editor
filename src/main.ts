import { type Editor, loadMermaid, MarkdownView, Notice, Plugin, setIcon, setTooltip, type TFile } from 'obsidian';
import { type Block, findVennBlock, isInCodeBlock } from './block.ts';
import { VennModal } from './editor.ts';
import { fromTemplate, openMermaid, type Pele } from './venn.ts';

const bodyLines = (block: Block, source: string) => source.split('\n').map((line) => (block.prefix + line).trimEnd());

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
    this.registerDomEvent(document, 'dblclick', (e) => this.openRendered(e), { capture: true });
    this.registerMarkdownPostProcessor((el, ctx) => {
      if (!el.querySelector('code.language-mermaid, .mermaid')) return;
      const info = ctx.getSectionInfo(el);
      const block = info && findVennBlock(info.text.split('\n'), info.lineStart);
      const file = this.app.vault.getFileByPath(ctx.sourcePath);
      if (!block || !file) return;
      el.addClass('venn-block');
      const button = el.createEl('button', { cls: 'venn-edit-button clickable-icon' });
      setIcon(button, 'blend');
      setTooltip(button, 'Edit Venn diagram');
      button.addEventListener('click', () => {
        const current = ctx.getSectionInfo(el);
        const now = current && findVennBlock(current.text.split('\n'), current.lineStart);
        if (now) void this.openInFile(file, now);
      });
    });
  }

  private blockAt(editor: Editor, line: number): Block | undefined {
    return findVennBlock(editor.getValue().split('\n'), line);
  }

  private openRendered(e: MouseEvent): void {
    const widget = (e.target as Element).closest('.cm-lang-mermaid');
    if (!widget?.querySelector('.pele-venn')) return;
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const cm = (view?.editor as { cm?: { posAtDOM(node: Node): number } } | undefined)?.cm;
    if (!view || !cm) return;
    e.preventDefault();
    e.stopPropagation();
    void this.openInEditor(view.editor, view.editor.offsetToPos(cm.posAtDOM(widget)).line);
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

  private openInFile(file: TFile, block: Block): Promise<void> {
    return this.open(block.source, async (source) => {
      await this.app.vault.process(file, (data) => {
        const lines = data.split('\n');
        const now = findVennBlock(lines, block.from);
        if (now?.from !== block.from || now.source !== block.source) {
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
