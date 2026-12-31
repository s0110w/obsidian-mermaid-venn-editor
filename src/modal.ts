import { type App, Modal, Notice, sanitizeHTMLToDom, setIcon } from 'obsidian';
import { VennEditor } from './editor.ts';
import { type Drawing, type Pele, toMermaid } from './venn.ts';

export class VennModal extends Modal {
  private readonly pele: Pele;
  private readonly initial: Drawing;
  private readonly isNew: boolean;
  private readonly save: (source: string) => Promise<void>;

  private savedSource: string;
  private warnedSource: string | undefined;
  private editor: VennEditor | undefined;

  constructor(app: App, pele: Pele, drawing: Drawing, isNew: boolean, save: (source: string) => Promise<void>) {
    super(app);
    this.pele = pele;
    this.initial = drawing;
    this.isNew = isNew;
    this.save = save;
    this.savedSource = toMermaid(drawing);
  }

  override onOpen(): void {
    this.modalEl.addClass('venn-editor-modal');
    this.setTitle(this.isNew ? 'Insert Venn diagram' : 'Edit Venn diagram');
    this.editor = new VennEditor(this.contentEl, this.pele, this.initial, {
      notify: (message) => new Notice(message),
      setIcon: (el, name) => setIcon(el, name),
      renderSvg: (svg) => sanitizeHTMLToDom(svg),
    });

    const footer = this.editor.root.createDiv('venn-footer');
    footer.createEl('button', { text: 'Cancel' }).addEventListener('click', () => this.close());
    footer
      .createEl('button', { text: this.isNew ? 'Insert' : 'Save', cls: 'mod-cta' })
      .addEventListener('click', () => void this.submit());

    this.scope.register(['Mod'], 'z', () => {
      this.editor?.undo();
      return false;
    });
    this.scope.register(['Mod', 'Shift'], 'z', () => {
      this.editor?.redo();
      return false;
    });
    this.scope.register(['Mod'], 'Enter', () => void this.submit());
  }

  override open(): void {
    super.open();
    this.editor?.focus();
  }

  override close(): void {
    if (this.editor?.isComposing()) return;
    const source = this.editor?.source();
    if (source !== undefined && source !== this.savedSource && source !== this.warnedSource) {
      this.warnedSource = source;
      new Notice('You have unsaved changes. Close again to discard them.');
      return;
    }
    super.close();
  }

  override onClose(): void {
    this.editor = undefined;
    this.contentEl.empty();
  }

  private async submit(): Promise<void> {
    const editor = this.editor;
    if (!editor || editor.isComposing()) return;
    if (editor.hasStrayTexts()) {
      new Notice('Some text is outside every region. Drag the red text into a region, or delete it.');
      return;
    }
    const source = editor.source();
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
}
