import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeToHash, decodeCode, encodeCode, markdownBlock, readHash } from '../src/share.ts';

test('encodeCode and decodeCode round-trip ASCII, UTF-8 Japanese, and emoji', () => {
  const samples = [
    '',
    'venn-beta\n  set A\n  set B',
    'venn-beta\n  title チーム構成\n  set A["インフラ"]:18.2\n  union A,B["認証 🚀"]:1.5\n  style A,B fill:#ffd166',
  ];
  for (const sample of samples) {
    const encoded = encodeCode(sample);
    assert.match(encoded, /^[A-Za-z0-9_-]*$/);
    assert.equal(decodeCode(encoded), sample);
  }
});

test('codeToHash and readHash round-trip diagram source with or without leading hash', () => {
  const source = 'venn-beta\n  set A["Frontend"]:20\n  set B["インフラ"]:12';
  const hash = codeToHash(source);
  assert.ok(hash.startsWith('#code='));
  assert.deepEqual(readHash(hash), { kind: 'ok', source });
  assert.deepEqual(readHash(hash.slice(1)), { kind: 'ok', source });
});

test('readHash returns none when no code parameter is present', () => {
  for (const hash of ['', '#', '#top', '#other=abc']) {
    assert.deepEqual(readHash(hash), { kind: 'none' });
  }
});

test('decodeCode and readHash reject malformed base64url and invalid UTF-8', () => {
  for (const bad of ['a', 'bad!chars', 'a+b/c=', '__8']) {
    assert.equal(decodeCode(bad), undefined, `expected undefined for ${bad}`);
    assert.deepEqual(readHash(`#code=${bad}`), { kind: 'invalid' });
  }
  assert.deepEqual(readHash('#code='), { kind: 'invalid' });
});

test('encodeCode uses the characters that are safe in a link', () => {
  assert.equal(encodeCode('???~~~'), 'Pz8_fn5-');
  assert.equal(decodeCode('Pz8_fn5-'), '???~~~');
});

test('backticks in the source cannot end the Markdown block', () => {
  assert.equal(markdownBlock('venn-beta'), '```mermaid\nvenn-beta\n```');
  assert.equal(markdownBlock('%% ````\nvenn-beta'), '`````mermaid\n%% ````\nvenn-beta\n`````');
});
