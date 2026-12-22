import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

// Bundle the navbar and icons once for every page. The account and the public site
// use the same custom element and styles from shared-assets.
const assets = new URL('../../shared-assets/src/assets/', import.meta.url);
const source = await readFile(new URL('navbar.js', assets), 'utf8');
const icons = {};
for (const [,url,file] of source.matchAll(/'(https:\/\/shared-assets\.lumaris\.fr\.eu\.org\/(icons\/[\w-]+\.svg))'/g)) {
  icons[url] = await readFile(new URL(file, assets), 'utf8');
}
if (!Object.keys(icons).length) throw new Error('No navigation icons found');
await build({
  stdin: { contents: source.replace('https://shared-assets.lumaris.fr.eu.org/logo/logo.png','/assets/logo/lumaris.png') },
  outfile: 'src/frontend/navbar.js', format:'esm', minify:true,
  banner: {js:'// Generated from shared-assets/src/assets/navbar.js by npm run build:navbar.'},
  define: { LUMARIS_NAV_ICONS: JSON.stringify(icons) }
});
