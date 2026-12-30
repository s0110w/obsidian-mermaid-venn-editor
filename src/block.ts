export interface Block {
  from: number;
  to: number;
  prefix: string;
  source: string;
}

const OPEN = /^((?:\s|>|[-*+]\s|\d+[.)]\s)*)(`{3,}|~{3,})\s*([^\s`]*)/;

/** Finds the Mermaid Venn code block that contains `line`. Fence lines count as inside. */
export function findVennBlock(lines: string[], line: number): Block | undefined {
  for (let from = 0; from <= line && from < lines.length; from++) {
    const open = OPEN.exec(lines[from]!);
    if (!open) continue;
    const fence = open[2]!;
    const prefix = open[1]!.replace(/[^\s>]/g, ' ');
    const strip = (text: string) =>
      text.startsWith(prefix) ? text.slice(prefix.length) : text.replace(/^[\s>]*/, '');
    const isClose = (text: string) => {
      const body = strip(text).trim();
      return body.length >= fence.length && body === fence[0]!.repeat(body.length);
    };
    let to = from + 1;
    while (to < lines.length && !isClose(lines[to]!)) to++;
    if (line <= to) {
      if (to === lines.length || open[3]!.toLowerCase() !== 'mermaid') return undefined;
      const source = lines.slice(from + 1, to).map(strip).join('\n');
      return splitSource(source) ? { from, to, prefix, source } : undefined;
    }
    from = to;
  }
  return undefined;
}

/** Splits front matter, directives and comments from the diagram body. Undefined if this is not a Venn diagram. */
export function splitSource(source: string): { head: string; body: string } | undefined {
  const match = /^((?:\s*---\n[\s\S]*?\n---[ \t]*\n)?(?:\s*%%\{[\s\S]*?\}%%|\s*%%[^\n]*\n)*\s*?)[ \t]*venn(?:-beta)?(?![\w-])/i.exec(source);
  if (!match) return undefined;
  return { head: match[1]!, body: 'venn-beta' + source.slice(match[0].length) };
}
