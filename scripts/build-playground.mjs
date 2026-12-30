import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'dist', 'playground');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

await build({
  entryPoints: [path.join(ROOT, 'src', 'playground.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  outfile: path.join(OUT, 'playground.js'),
});

for (const [from, to] of [
  ['styles.css', 'styles.css'],
  ['playground/index.html', 'index.html'],
  ['playground/playground.css', 'playground.css'],
]) {
  fs.copyFileSync(path.join(ROOT, from), path.join(OUT, to));
}
