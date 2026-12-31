import { parse, register, render } from 'pele/core';
import venn from 'pele/diagrams/venn';
import { type IconName, VennEditor } from './editor.ts';
import { codeToHash, markdownBlock, readHash } from './share.ts';
import { type Drawing, openMermaid, type Pele } from './venn.ts';

register(venn);

const pele: Pele = { parse, render };
const SVG_NS = 'http://www.w3.org/2000/svg';
const THEME_KEY = 'venn-playground-theme';

const STARTER = `venn-beta
  title Team
  set A["Frontend"]:20
    text t1["React"]
  set B["Backend"]:12
  set C["Infra"]:18.2
  union A,B["Shared"]:3
    text t2["OpenAPI"]
  union A,C:3.29
  union B,C:2.8
  union A,B,C["Auth"]:0.841
  style A,B fill:#ffd166`;

type IconShape = readonly [tag: 'path' | 'circle' | 'line' | 'polyline', attrs: Record<string, string>];

const ICONS: Record<IconName, readonly IconShape[]> = {
  'mouse-pointer-2': [
    ['path', { d: 'M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z' }],
  ],
  circle: [['circle', { cx: '12', cy: '12', r: '10' }]],
  type: [
    ['polyline', { points: '4 7 4 4 20 4 20 7' }],
    ['line', { x1: '9', x2: '15', y1: '20', y2: '20' }],
    ['line', { x1: '12', x2: '12', y1: '4', y2: '20' }],
  ],
  'undo-2': [
    ['path', { d: 'M9 14 4 9l5-5' }],
    ['path', { d: 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11' }],
  ],
  'redo-2': [
    ['path', { d: 'm15 14 5-5-5-5' }],
    ['path', { d: 'M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13' }],
  ],
  'trash-2': [
    ['path', { d: 'M3 6h18' }],
    ['path', { d: 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6' }],
    ['path', { d: 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2' }],
    ['line', { x1: '10', x2: '10', y1: '11', y2: '17' }],
    ['line', { x1: '14', x2: '14', y1: '11', y2: '17' }],
  ],
};

function setIcon(target: HTMLElement, name: IconName): void {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of ICONS[name]) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) shape.setAttribute(k, v);
    svg.append(shape);
  }
  target.replaceChildren(svg);
  const label = target.getAttribute('aria-label');
  if (label && !target.hasAttribute('title')) target.title = label;
}

const FORBIDDEN_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed']);
const DANGEROUS_URI = /^(javascript|vbscript|data):/i;

function renderSvg(svg: string): Node {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
    throw new Error('Failed to parse rendered SVG.');
  }
  for (const node of [root, ...root.querySelectorAll('*')]) {
    if (FORBIDDEN_TAGS.has(node.localName.toLowerCase())) {
      node.remove();
      continue;
    }
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      const local = attr.localName.toLowerCase();
      const value = attr.value.replace(/[\u0000-\u0020]+/g, '');
      if (name.startsWith('on') || (local === 'href' && DANGEROUS_URI.test(value))) {
        node.removeAttributeNode(attr);
      }
    }
  }
  return document.importNode(root, true);
}

function byId<T extends HTMLElement>(id: string, ctor: { new (): T }): T {
  const node = document.getElementById(id);
  if (!(node instanceof ctor)) throw new Error(`Missing element #${id}`);
  return node;
}

const editorHost = byId('pg-editor', HTMLDivElement);
const codeInput = byId('pg-code', HTMLTextAreaElement);
const codeError = byId('pg-error', HTMLParagraphElement);
const applyButton = byId('pg-apply', HTMLButtonElement);
const revertButton = byId('pg-revert', HTMLButtonElement);
const copyMermaidButton = byId('pg-copy-mermaid', HTMLButtonElement);
const copyMarkdownButton = byId('pg-copy-markdown', HTMLButtonElement);
const copySvgButton = byId('pg-copy-svg', HTMLButtonElement);
const shareButton = byId('pg-share', HTMLButtonElement);
const themeButton = byId('pg-theme', HTMLButtonElement);
const toast = byId('pg-toast', HTMLDivElement);

let toastTimer: number | undefined;
function notify(message: string): void {
  toast.textContent = message;
  toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 3000);
}

async function copyText(text: string, label: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    notify(`${label} copied.`);
    return true;
  } catch {
    notify(`Could not copy ${label.toLowerCase()}.`);
    return false;
  }
}

type Theme = 'light' | 'dark';

function readSavedTheme(): Theme | undefined {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'light' || saved === 'dark' ? saved : undefined;
  } catch {
    return undefined;
  }
}

function applyTheme(theme: Theme, persist = false): void {
  document.documentElement.dataset.theme = theme;
  themeButton.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
  themeButton.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  if (!persist) return;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {}
}

let currentTheme: Theme = readSavedTheme() ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
applyTheme(currentTheme);

themeButton.addEventListener('click', () => {
  currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
  applyTheme(currentTheme, true);
});

function loadInitial(): { drawing: Drawing; warning?: string } {
  const hash = readHash(location.hash);
  if (hash.kind === 'ok') {
    try {
      return { drawing: openMermaid(hash.source, pele) };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        drawing: openMermaid(STARTER, pele),
        warning: `Could not open diagram from link: ${detail}`,
      };
    }
  }
  if (hash.kind === 'invalid') {
    return {
      drawing: openMermaid(STARTER, pele),
      warning: 'Could not decode diagram from link. Showing the starter diagram.',
    };
  }
  return { drawing: openMermaid(STARTER, pele) };
}

const initial = loadInitial();
/** Whether the code has edits that are not in the diagram yet. */
let dirty = false;
const editor = new VennEditor(editorHost, pele, initial.drawing, {
  notify,
  setIcon,
  renderSvg,
  previewTitle: 'Rendered preview',
  showCode: false,
  onChange: (source) => {
    if (!dirty) showSource(source);
  },
});

if (initial.warning) notify(initial.warning);

/** What the page can restore: the starter diagram, the link, or the last copy. */
let savedSource = editor.source();

function showSource(source: string): void {
  dirty = false;
  revertButton.hidden = true;
  codeInput.value = source;
  codeError.textContent = '';
}

/** Puts the edits of the code into the diagram. Returns false, and keeps the edits, if the code is not valid. */
function applyCode(): boolean {
  if (!dirty) return true;
  try {
    editor.load(openMermaid(codeInput.value, pele));
  } catch (error) {
    codeError.textContent = error instanceof Error ? error.message : String(error);
    return false;
  }
  showSource(editor.source());
  return true;
}

codeInput.addEventListener('input', () => {
  dirty = true;
  revertButton.hidden = false;
});
applyButton.addEventListener('click', applyCode);
revertButton.addEventListener('click', () => showSource(editor.source()));

// The diagram and the code must not change apart. So the first press or focus in the diagram only applies the code.
const applyFirst = (e: Event) => {
  if (!dirty) return;
  e.preventDefault();
  e.stopPropagation();
  if (applyCode()) editor.focus();
  else {
    notify('The code has an error. Fix it, or revert the code to edit the diagram.');
    codeInput.focus();
  }
};
editorHost.addEventListener('pointerdown', applyFirst, true);
editorHost.addEventListener('click', applyFirst, true);
editorHost.addEventListener('focusin', applyFirst, true);

/** The diagram as code, or undefined if a part of it would be lost. */
function output(): string | undefined {
  if (!applyCode()) notify('The code has an error. Fix it, or revert the code first.');
  else if (editor.hasStrayTexts()) notify('Some text is outside every region. Drag the red text into a region, or delete it.');
  else return editor.source();
  return undefined;
}

async function copyOutput(label: string, toText: (source: string) => string): Promise<void> {
  const source = output();
  if (source === undefined) return;
  try {
    // The page cannot open an SVG, so a copy of it does not save the diagram.
    if ((await copyText(toText(source), label)) && label !== 'SVG') savedSource = source;
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error));
  }
}

window.addEventListener('beforeunload', (e) => {
  if (dirty || editor.source() !== savedSource) e.preventDefault();
});

codeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
    e.preventDefault();
    applyCode();
  }
});

copyMermaidButton.addEventListener('click', () => void copyOutput('Mermaid code', (source) => source));
copyMarkdownButton.addEventListener('click', () => void copyOutput('Markdown block', markdownBlock));
copySvgButton.addEventListener('click', () => void copyOutput('SVG', (source) => pele.render(source).svg));
shareButton.addEventListener('click', () =>
  void copyOutput('Share link', (source) => {
    history.replaceState(null, '', codeToHash(source));
    return location.href;
  }),
);

window.addEventListener('hashchange', () => {
  const hash = readHash(location.hash);
  if (hash.kind === 'none') return;
  if (hash.kind === 'invalid') {
    notify('Could not decode diagram from link.');
    return;
  }
  if (hash.source === editor.source()) return;
  if (dirty && !window.confirm('Open the link and discard the code that is not applied?')) return;
  try {
    editor.load(openMermaid(hash.source, pele));
    savedSource = editor.source();
    showSource(savedSource);
  } catch (error) {
    notify(`Could not open diagram from link: ${error instanceof Error ? error.message : String(error)}`);
  }
});

window.addEventListener('keydown', (e) => {
  if (e.isComposing || e.altKey || !(e.metaKey || e.ctrlKey)) return;
  const target = e.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  ) {
    return;
  }
  const lower = e.key.toLowerCase();
  if (dirty && (lower === 'z' || lower === 'y')) return applyFirst(e);
  if (lower === 'z') {
    e.preventDefault();
    if (e.shiftKey) editor.redo();
    else editor.undo();
  } else if (lower === 'y' && !e.shiftKey && e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    editor.redo();
  }
});
