const HASH_PREFIX = 'code=';

export type HashResult =
  | { kind: 'none' }
  | { kind: 'ok'; source: string }
  | { kind: 'invalid' };

export function encodeCode(source: string): string {
  const bytes = new TextEncoder().encode(source);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCode(encoded: string): string | undefined {
  if (encoded === '') return '';
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) return undefined;
  try {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (encoded.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export function codeToHash(source: string): string {
  return `#${HASH_PREFIX}${encodeCode(source)}`;
}

export function readHash(hash: string): HashResult {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw.startsWith(HASH_PREFIX)) return { kind: 'none' };
  const payload = raw.slice(HASH_PREFIX.length);
  if (!payload) return { kind: 'invalid' };
  const source = decodeCode(payload);
  return source === undefined ? { kind: 'invalid' } : { kind: 'ok', source };
}

/** The fence is longer than any run of backticks in the source, so the source cannot end the block. */
export function markdownBlock(source: string): string {
  const longest = Math.max(2, ...(source.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}mermaid\n${source}\n${fence}`;
}
