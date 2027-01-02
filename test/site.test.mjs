import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

// The site is made of files only: these tests read them as Cloudflare does.
const root = new URL('../src/frontend/', import.meta.url);
const read = path => readFile(new URL('.' + path, root), 'utf8');
const exists = path => stat(new URL('.' + path, root)).then(info => info.isFile(), () => false);

const rules = (await read('/_redirects')).split('\n').filter(line => line && !line.startsWith('#'))
  .map(line => line.split(/\s+/)).map(([from, to, status]) => ({ from, to, status: Number(status) }));
/** File behind an address of the site, with the rules of `_redirects`. */
function fileFor(path) {
  for (const { from, to, status } of rules) {
    const match = path.match(new RegExp('^' + from.replace(/[.]/g, '\\$&').replace(/:\w+/g, '[^/]+').replace('*', '(.*)') + '$'));
    if (!match) continue;
    if (status !== 200) return fileFor(to);
    const target = to.replace(':splat', match[1] ?? '');
    return target.endsWith('/') ? target + 'index.html' : /\.\w+$|apple-app/.test(target) ? target : target + '.html';
  }
  return path;
}
const page = path => read(fileFor(path));

/** Headers of an address, with the rules of `_headers`. */
const headerText = await read('/_headers');
function headersFor(path) {
  const found = new Map();
  for (const block of headerText.split('\n').filter(line => !line.startsWith('#')).join('\n').split(/\n(?=\/)/)) {
    const [pattern, ...lines] = block.trim().split('\n');
    const expression = '^' + pattern.replace(/[.]/g, '\\$&').replace(/:\w+/g, '[^/]+').replace('*', '.*') + '$';
    if (!new RegExp(expression).test(path)) continue;
    for (const line of lines.map(line => line.trim()).filter(Boolean)) {
      if (line.startsWith('! ')) found.delete(line.slice(2).toLowerCase());
      else found.set(line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim());
    }
  }
  return found;
}

const PUBLIC = ['/', '/demo', '/how-it-works', '/security', '/help', '/about-us', '/luma', '/pro', '/sign-up', '/sign-in', '/lumaquiz', '/sign-in-card'];
const ACCOUNT = ['home', 'wsx', 'workspace', 'parents', 'files', 'ai', 'luma', 'tools', 'settings', 'account', 'all', 'websites'];

test('public pages are readable without JavaScript or an account', async () => {
  for (const path of PUBLIC) {
    const html = await page(path);
    assert.match(html, /<h1>/, path);
    assert.ok(html.includes('href="/navigation.css"'), path);
  }
  const guide = await page('/how-it-works');
  for (const term of ['Leitner', 'ÉcoleDirecte', 'Espace parents', 'JavaScript', 'LumaQuiz', 'MEGA', 'Réveils']) assert.ok(guide.includes(term), term);
  const pro = await page('/pro');
  for (const term of ['99 €', '14 jours', 'Luma à la voix', 'ÉcoleDirecte', 'renouvellement manuel']) assert.ok(pro.toLowerCase().includes(term.toLowerCase()), term);
  const luma = await page('/luma');
  for (const term of ['Luma', 'galaxie', '20 secondes', 'ÉcoleDirecte']) assert.ok(luma.toLowerCase().includes(term.toLowerCase()), term);
  for (const [path, html] of [['/pro', pro], ['/luma', luma], ['/help', await page('/help')]]) {
    assert.ok(html.includes(`rel="canonical" href="https://lumaris.fr.eu.org${path}"`), path);
    assert.match(html, /application\/ld\+json/, path);
  }
});

test('the published addresses are the ones that receive e-mail', async () => {
  const sources = await Promise.all([page('/help'), page('/security'), read('/pages/help/script.js'), read('/llms.txt')]);
  assert.ok(sources[0].includes('href="mailto:team@support.lumaris.fr.eu.org"'));
  assert.ok(sources[1].includes('privacy@support.lumaris.fr.eu.org'));
  for (const source of sources) assert.doesNotMatch(source, /@(?:help|security|legal)\.lumaris/);
});

test('every address leads to an existing file, within the limits of Cloudflare', async () => {
  const dynamic = rules.filter(({ from }) => /[:*]/.test(from));
  assert.ok(dynamic.length <= 100 && rules.length - dynamic.length <= 2000);
  assert.equal(new Set(rules.map(({ from }) => from)).size, rules.length);
  for (const { from } of rules) {
    if (from.includes('*')) continue;
    const path = from.replace(':user', 'demo');
    assert.ok(await exists(fileFor(path)), path);
  }
  for (const line of headerText.split('\n')) assert.ok(line.length <= 2000, line.slice(0, 60));
});

test('the sitemap and robots file describe public pages only', async () => {
  const sitemap = await read('/sitemap.xml');
  const urls = [...sitemap.matchAll(/<loc>https:\/\/lumaris\.fr\.eu\.org([^<]*)<\/loc>/g)].map(match => match[1]);
  for (const path of ['/', '/luma', '/pro', '/sign-in']) assert.ok(urls.includes(path), path);
  for (const path of urls) assert.doesNotMatch(await page(path), /content="noindex/, path);
  assert.match(await read('/robots.txt'), /Sitemap: https:\/\/lumaris\.fr\.eu\.org\/sitemap\.xml/);
});

test('account pages share one file for every account, and never enter a search engine', async () => {
  for (const name of ACCOUNT) {
    const html = await page('/account/demo/pages/' + name);
    assert.ok(html.includes('src="/account-runtime.js"'), name);
    assert.ok(html.includes('href="/navigation.css"'), name);
    assert.ok(html.includes('src="/navbar.js"'), name);
    assert.match(html, /noindex/, name);
    for (const [, path] of html.matchAll(/(?:src|href)="(\/(?:account-pages|lib|styles)\/[^"?]+)/g)) assert.ok(await exists(path), `${name} : ${path}`);
  }
});

test('the content policy protects each page and lets the film play', async () => {
  for (const path of [...PUBLIC, '/account/demo/pages/home', '/account/demo/pages/parents', '/account/demo/pages/workspace', '/account/demo/pages/tools']) {
    const headers = headersFor(path);
    const policy = headers.get('content-security-policy') || '';
    const directive = name => policy.split('; ').find(rule => rule.startsWith(name + ' ')) || '';
    assert.match(policy, /frame-ancestors 'none'/, path);
    assert.match(policy, /object-src 'none'/, path);
    assert.doesNotMatch(directive('script-src'), /shared-assets|unsafe-inline/, path);
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    if (['/demo', '/account/demo/pages/parents'].includes(path)) {
      assert.match(await page(path), /data-film/);
      assert.match(directive('frame-src'), /shared-assets\.lumaris\.fr\.eu\.org\/presentation\/film\/$/);
    }
  }
  assert.match(headersFor('/code-sandbox').get('content-security-policy'), /^sandbox allow-scripts; default-src 'none'/);
});

test('home keeps the 3D story and the separate demo serves all responsive captures', async () => {
  const home = await page('/');
  const tracks = home.split('<section data-track').slice(1);
  assert.deepEqual(tracks.map(track => track.match(/class="slide"/g).length), [4, 7]);
  assert.match(tracks[0], /id="scene"/);
  assert.match(tracks[1], /id="long-tube-scene"/);
  assert.doesNotMatch(home, /<section class="tour wrap" id="demo"/);
  assert.match(home, /class="app-showcase/);
  const demo = await page('/demo');
  assert.match(demo, /<section class="tour wrap" id="demo"/);
  assert.match(demo, /class="demo-hero/);
  assert.doesNotMatch(demo, /data-track/);
  const asset = path => readFile(new URL('.' + path, root));
  for (const model of ['homepage', 'long-tube', '3d']) {
    const file = await asset('/assets/models/' + model + '.glb');
    assert.equal(file.toString('ascii', 0, 4), 'glTF');
    assert.equal(file.readUInt32LE(8), file.length);
  }
  const screens = [...demo.matchAll(/href="#demo-([a-z-]+)" data-caption="[^"]+"/g)].map(m => m[1]);
  assert.equal(new Set(screens).size, screens.length);
  for (const key of ['home', 'all', 'devoirs', 'subjects', 'subject', 'chapter', 'course', 'definitions',
    'import', 'export', 'methods', 'flashcards-review', 'lumaquiz', 'timetable', 'tout']) assert.ok(screens.includes(key), key);
  assert.doesNotMatch(demo, /#demo-(ai|tools|notes)\b/);
  for (const key of screens) {
    for (const [size, width, height] of [['desktop', 2320, 1680], ['mobile', 1170, key === 'tout' ? 4788 : 2532]]) {
      const file = await asset('/assets/preview/' + key + '-' + size + '.png');
      assert.equal(file.readUInt32BE(0), 0x89504e47);
      assert.deepEqual([file.readUInt32BE(16), file.readUInt32BE(20)], [width, height], key + ' ' + size);
    }
  }
});

test('each tour link resolves to a public page and an existing section', async () => {
  for (const [, path, id] of (await page('/')).matchAll(/href="(\/[^"#]*)#([^"]+)"/g)) {
    const html = await page(path);
    if (id === 'methodes') assert.equal(html.match(/data-group="methods"/g).length, 11);
    else if (id.startsWith('demo-')) assert.ok(html.includes('href="#' + id + '" data-caption='), id);
    else assert.ok(html.includes('id="' + id + '"'), path + '#' + id);
  }
});

test('about is centered on the team, guide navigation is unique and the cookie notice is concise', async () => {
  const about = await page('/about-us');
  assert.match(about, /L’équipe Lumaris/);
  assert.doesNotMatch(about, /<canvas|data-track|about-us\/script/);
  const navbar = (await page('/')).match(/<site-navbar[\s\S]*?<\/site-navbar>/)?.[0] || '';
  assert.equal((navbar.match(/href="\/how-it-works"/g) || []).length, 1);
  const notice = await read('/pages/privacy-notice.js');
  assert.match(notice, /Cookies indispensables/);
  assert.match(notice, /Compris/);
  assert.doesNotMatch(notice, /Tout accepter|Refuser/);
});

test('both calculators can run under the account content policy', async () => {
  const { calculate } = await import('../src/frontend/lib/calculator.js');
  assert.equal(calculate('2(3+4)−3^2'), 5);
  assert.equal(calculate('cos(0)+√(9)'), 4);
  assert.equal(calculate('2^3^2'), 512);
  assert.equal(calculate('10^(2)'), 100);
  assert.throws(() => calculate('not a number'));
});

test('apple-app-site-association enables universal links for LumaQuiz', async () => {
  const path = '/.well-known/apple-app-site-association';
  assert.match(headersFor(path).get('content-type'), /^application\/json/);
  const detail = JSON.parse(await read(path))?.applinks?.details?.[0];
  assert.ok(detail?.appIDs?.includes('Q52JTDXG79.com.danielersen.lumaris'));
  assert.ok(detail?.components?.some(component => component['/'] === '/lumaquiz'));
});

test('static cache headers and private robots headers are configured safely', async () => {
  assert.equal(headersFor('/assets/models/homepage.glb').get('cache-control'), 'public, max-age=86400, stale-while-revalidate=604800');
  assert.equal(headersFor('/account-assets/other/mega.png').get('cache-control'), 'public, max-age=86400, stale-while-revalidate=604800');
  assert.doesNotMatch(headersFor('/assets/logo/lumaris.png').get('cache-control'), /immutable/);
  assert.match(headersFor('/assets/preview/home-desktop.png').get('cache-control'), /max-age=2592000/);
  assert.match(headersFor('/lib/film.js').get('cache-control'), /stale-while-revalidate=/);
  assert.match(headersFor('/').get('cache-control'), /must-revalidate/);
  assert.match(headersFor('/demo').get('cache-control'), /must-revalidate/);
  for (const path of ['/account/demo/pages/home', '/account-pages/home/', '/sign-in-card', '/code-sandbox']) {
    assert.equal(headersFor(path).get('x-robots-tag'), 'noindex, nofollow', path);
  }
  const signInCardHeaders = headersFor('/pages/sign-in/card');
  assert.equal(signInCardHeaders.get('cache-control'), 'private, no-cache');
  assert.equal(signInCardHeaders.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(headersFor('/account/demo/pages/home').get('cache-control'), 'private, no-cache');
  for (const path of ['/', '/luma', '/pro', '/demo', '/how-it-works', '/lumaquiz', '/about-us', '/security', '/help']) {
    assert.equal(headersFor(path).get('x-robots-tag'), undefined, path);
  }
});

test('demo film fullscreen control stays hover/focus-only and hero reveals cover public pages', async () => {
  const filmCss = await read('/styles/film.css');
  assert.match(filmCss, /\.film:is\(:hover, \.show\) \.film-bar > \*, \.film-bar:has\(:focus-visible\) > \* \{ opacity: 1; \}/);
  assert.match(filmCss, /\.film\.idle \.film-bar > button:first-child \{ opacity: 1; \}/);
  assert.doesNotMatch(filmCss, /\.film\.idle \.film-bar > \* \{ opacity: 1; \}/);
  const filmJs = await read('/lib/film.js');
  assert.match(filmJs, /lumaris_media_volume/);
  assert.match(filmJs, /lumaris_luma_voice_muted/);
  assert.match(filmJs, /volumechange/);
  const publicCss = await read('/pages/style.css');
  for (const selector of ['.page-hero > div:first-child', '.demo-hero > div:first-child', '.help-hero-copy', '.team-intro', '.luma-public-copy', '.pro-hero-copy', '.join > section:first-child']) {
    assert.ok(publicCss.includes(selector), selector);
  }
  const heroJs = await read('/lib/hero.js');
  assert.match(heroJs, /data-lumaris-reduce-motion|lumarisReduceMotion/);
  assert.match(heroJs, /webglcontextrestored/);
});

test('AI model menu keeps level headings and avoids clipping on narrow laptops', async () => {
  const menuJs = await read('/account-pages/ai/model-menu.js');
  assert.match(menuJs, /levelHeading\("Fonction"\)/);
  assert.match(menuJs, /levelHeading\("Fournisseur"\)/);
  assert.match(menuJs, /levelHeading\("Modèle"\)/);
  const aiCss = await read('/account-pages/ai/style.css');
  assert.match(aiCss, /calc\(100vw - var\(--ai-sidebar\) - 48px\)/);
  assert.match(aiCss, /min-height:\s*44px/);
  assert.match(aiCss, /max-height:\s*920px/);
});
