export interface Block {
  from: number;
  to: number;
  prefix: string;
  source: string;
}

const OPEN = /^((?:\s|>|(?:[-*+]|\d+[.)])\s(?:\s*\[.\]\s)?)*)(`{3,}(?!.*`)|~{3,})\s*([^\s`]*)/;

interface Fence extends Block {
  lang: string;
  closed: boolean;
}

function* fencesIn(lines: string[]): Generator<Fence> {
  for (let from = 0; from < lines.length; from++) {
    const open = OPEN.exec(lines[from]!);
    if (!open) continue;
    const fence = open[2]!;
    const prefix = open[1]!.replace(/\[.\]\s/g, '').replace(/[^\s>]/g, ' ');
    const strip = (text: string) =>
      (text.startsWith(prefix) ? text.slice(prefix.length) : text.replace(/^[\s>]*/, '')).replace(/\r$/, '');
    const isClose = (text: string) => {
      const body = strip(text).trim();
      return body.length >= fence.length && body === fence[0]!.repeat(body.length);
    };
    let to = from + 1;
    while (to < lines.length && !isClose(lines[to]!)) to++;
    const source = lines.slice(from + 1, to).map(strip).join('\n');
    yield { from, to, prefix, source, lang: open[3]!.toLowerCase(), closed: to < lines.length };
    from = to;
  }
}

function fenceAt(lines: string[], line: number): Fence | undefined {
  for (const fence of fencesIn(lines)) {
    if (line <= fence.to) return line < fence.from ? undefined : fence;
  }
  return undefined;
}

function toVennBlock(fence: Fence | undefined): Block | undefined {
  if (!fence?.closed || fence.lang !== 'mermaid' || !splitSource(fence.source)) return undefined;
  const { from, to, prefix, source } = fence;
  return { from, to, prefix, source };
}

/** Finds the Mermaid Venn code block that contains `line`. Fence lines count as inside. */
export function findVennBlock(lines: string[], line: number): Block | undefined {
  return toVennBlock(fenceAt(lines, line));
}

/**
 * Finds the Venn block behind diagram `index` of the `count` diagrams that Obsidian drew from lines `from` to `to`.
 * Undefined if the diagrams and the blocks cannot be paired with certainty.
 */
export function findDrawnBlock(lines: string[], from: number, to: number, index: number, count: number): Block | undefined {
  const fences = [...fencesIn(lines)].filter((fence) => fence.to >= from && fence.from <= to);
  // Obsidian ends an unclosed fence with its quote or list item. Here it runs on and can hide a block that is drawn.
  const isUncertain = (fence: Fence) => fence.from < from || fence.to > to || fence.source.split('\n').some((line) => OPEN.test(line));
  const hasHtml = lines.slice(from, to + 1).some((line) => /class\s*=/i.test(line));
  if (hasHtml || fences.some(isUncertain)) return undefined;
  const mermaid = fences.filter((fence) => fence.lang === 'mermaid');
  return mermaid.length === count ? toVennBlock(mermaid[index]) : undefined;
}

/** The last line of the quote at `line`. A paragraph in a quote can go on without `>`. A fence cannot. */
export function quoteEnd(lines: string[], line: number): number {
  const goesOn = (text = '') => /^\s*>/.test(text) || (text.trim() !== '' && !OPEN.test(text));
  while (goesOn(lines[line + 1])) line++;
  return line;
}

/** The line of `data` where `part` starts. Undefined if `part` is not there, or occurs again with any indentation. */
export function findPart(data: string, part: string): number | undefined {
  [data, part] = [data, part].map((text) => text.replaceAll('\r\n', '\n')) as [string, string];
  const start = data.indexOf(part);
  // Obsidian removes the indentation from an embedded list item or footnote, which can make it look like another block.
  const [flatData, flatPart] = [data, part].map((text) => text.replace(/^[ \t]+/gm, '')) as [string, string];
  if (start < 0 || flatData.indexOf(flatPart) !== flatData.lastIndexOf(flatPart)) return undefined;
  return data.slice(0, start).split('\n').length - 1;
}

/** Whether text inserted here would break a code block. Only the end of the closing fence line is safe. */
export function isInCodeBlock(lines: string[], { line, ch }: { line: number; ch: number }): boolean {
  const fence = fenceAt(lines, line);
  return fence !== undefined && (line < fence.to || ch < lines[line]!.trimEnd().length);
}

/** Splits front matter, directives and comments from the diagram body. Undefined if this is not a Venn diagram. */
export function splitSource(source: string): { head: string; body: string } | undefined {
  const match = /^((?:\s*---\n[\s\S]*?\n---[ \t]*\n)?(?:\s*%%\{[\s\S]*?\}%%|\s*%%[^\n]*\n)*\s*?)[ \t]*venn(?:-beta)?(?![\w-])/i.exec(source);
  if (!match) return undefined;
  return { head: match[1]!, body: 'venn-beta' + source.slice(match[0].length) };
}
