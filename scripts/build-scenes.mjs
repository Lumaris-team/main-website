// Bundle once so the public pages use the same local build on every account.
import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
const out = 'src/frontend/assets/orbit';
await mkdir(out, { recursive: true });
await build({
  entryPoints: ['scripts/orbit.js'], outfile: out + '/scene.js',
  bundle: true, minify: true, format: 'esm', legalComments: 'eof'
});
for (const [source, target] of [
  ['three/LICENSE', 'three-license.txt'],
  ['@fontsource-variable/manrope/LICENSE', 'manrope-license.txt'],
  ['@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2', 'manrope.woff2']
]) await copyFile('node_modules/' + source, out + '/' + target);
