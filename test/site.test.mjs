import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import './resolve.mjs';
const {default:site}=await import('../src/index.ts');

const request = (path, cookie) => new Request('https://lumaris.test' + path,
  { headers: cookie ? {Cookie: 'lumaris_session=' + cookie} : {} });
const ASSETS = {
  async fetch(req) {
    let path = new URL(req.url).pathname;
    if (path.endsWith('/')) path += 'index.html';
    if (path.endsWith('/card')) path += '.html';
    return new Response(await readFile(new URL('../src/frontend' + path, import.meta.url)), {
      headers: {'Content-Type': 'text/html; charset=utf-8'}
    });
  }
};

test('public pages are readable without JavaScript or an account', async () => {
  for (const path of ['/', '/demo', '/how-it-works', '/security', '/help', '/about-us', '/luma', '/pro', '/sign-up', '/sign-in', '/lumaquiz', '/sign-in-card']) {
    const response = await site.fetch(request(path), { ASSETS });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<h1>/);
    assert.ok(html.includes('href="/navigation.css"'), path);
    if (path === '/how-it-works') {
      for (const term of ['Leitner', 'ÉcoleDirecte', 'Espace parents', 'JavaScript', 'LumaQuiz', 'MEGA', 'Réveils']) assert.ok(html.includes(term));
    }
    if (path === '/pro') {
      for (const term of ['99 €', '14 jours', 'Luma à la voix', 'ÉcoleDirecte', 'renouvellement manuel']) assert.ok(html.toLowerCase().includes(term.toLowerCase()));
      assert.match(html, /rel="canonical" href="https:\/\/lumaris\.fr\.eu\.org\/pro"/);
      assert.match(html, /application\/ld\+json/);
      assert.doesNotMatch(html, /google-site-verification/);
    }
    if (path === '/help') {
      assert.ok(html.includes('href="mailto:team@help.lumaris.fr.eu.org"'));
      assert.match(html, /rel="canonical" href="https:\/\/lumaris\.fr\.eu\.org\/help"/);
    }
    if (path === '/luma') {
      for (const term of ['Luma', 'galaxie', '20 secondes', 'ÉcoleDirecte']) assert.ok(html.toLowerCase().includes(term.toLowerCase()));
      assert.match(html, /rel="canonical" href="https:\/\/lumaris\.fr\.eu\.org\/luma"/);
      assert.match(html, /application\/ld\+json/);
    }
  }
  const redirect = await site.fetch(request('/lumaquiz/?code=123456'), {ASSETS});
  assert.equal(redirect.headers.get('Location'), 'https://lumaris.test/lumaquiz?code=123456');
});

test('Lumaris Pro is included in the public sitemap and robots index', async () => {
  const sitemap = await (await site.fetch(request('/sitemap.xml'), { ASSETS })).text();
  assert.ok(sitemap.includes('https://lumaris.fr.eu.org/luma'));
  assert.ok(sitemap.includes('https://lumaris.fr.eu.org/pro'));
  const robots = await (await site.fetch(request('/robots.txt'), { ASSETS })).text();
  assert.match(robots, /Sitemap: https:\/\/lumaris\.fr\.eu\.org\/sitemap\.xml/);
});

test('dashboard routes preserve the account prefix, including workspace alias', async () => {
  for (const page of ['home','wsx','workspace','parents','files','ai','tools','settings','account','all','websites']) {
    const response = await site.fetch(request('/account/demo/pages/' + page), { ASSETS });
    const html = await response.text();
    assert.ok(html.includes('/account-runtime.js'));
    assert.ok(html.includes('href="/navigation.css"'), page);
    assert.ok(html.includes('src="/navbar.js"'), page);
    assert.ok(html.includes('/account/demo/pages/' + page + '/'), page);
    assert.ok(response.headers.get('Cache-Control').includes('no-store'));
  }
});

test('an unexpected failure never exposes its cause', async t => {
  t.mock.method(console, 'error', () => {});
  const broken = {ASSETS: {fetch: async () => { throw new Error('secret detail at /private/path'); }}};
  const response = await site.fetch(request('/'), broken);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.doesNotMatch(await response.text(), /secret|private/);
});

test('invalid cookie encoding does not break session bootstrap', async () => {
  const response = await site.fetch(request('/auth/session', '%xx'), {});
  assert.deepEqual(await response.json(), {valid:false});
});

test('temporary failures preserve cookies, a confirmed expiry clears them', async t => {
  let payload = {valid:false, reason:'auth_worker_error'};
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  const resolve = () => site.fetch(request('/auth/session','test%3Aid'), {});
  const unavailable = await resolve();
  assert.equal(unavailable.status,503);
  assert.equal(unavailable.headers.get('Set-Cookie'),null);
  payload = {valid:false,reason:'session_expired'};
  assert.match((await resolve()).headers.get('Set-Cookie'),/Max-Age=0/);
  payload = {valid:true,username:'test',jwt:'demo',oneTimeToken:'ott',role:'parent'};
  const valid = await resolve();
  assert.equal(valid.headers.get('Set-Cookie'),null); // no sliding expiry
  assert.equal((await valid.json()).role,'parent');
});

test('a live game code stays with the creator, can expire and never returns a secret', async t => {
  const {QuizDirectory} = await import('../src/index.ts');
  let saved, expiry;
  const storage = {
    get: async () => saved,
    put: async (_, value) => { saved = value; },
    setAlarm: async time => { expiry = time; },
    delete: async () => { saved = undefined; },
  };
  const directory = new QuizDirectory({storage});
  const env = {
    QUIZ_DIRECTORY: {idFromName: code=>code, get:()=>({fetch:(url,init)=>directory.fetch(new Request(url,init))})},
    LUMAQUIZ_DIRECTORY_KEY: 'test'
  };
  const register = (username, key='test') => site.fetch(new Request('https://lumaris.test/api/lumaquiz/register', {
    method:'POST', body:JSON.stringify({code:'123456',username,key,ttl:21600})
  }),env);
  assert.equal((await register('other','wrong')).status,403);
  assert.equal((await register('other',['test'])).status,403);
  assert.equal(saved,undefined);
  assert.equal((await register('creator')).status,200);
  assert.equal((await register('other')).status,409);
  const lookup = await site.fetch(request('/api/lumaquiz/lookup?code=123456'),env);
  assert.deepEqual(await lookup.json(),{found:true,username:'creator'});
  const later = expiry + 1;
  t.mock.method(Date,'now',()=>later);
  await directory.alarm();
  assert.equal(saved,undefined);
  assert.equal((await register('other')).status,200);
});

test('a quiz code is listed only when its own account confirms it, without a shared key', async t => {
  t.mock.method(console, 'warn', () => {});
  const proof = '3f0c1f5e-6a55-4c53-9c0e-0d4c8a1b2c3d';
  let stored;
  const env = {QUIZ_DIRECTORY: {idFromName: code=>code, get:()=>({fetch:async (_,init)=>{
    stored = JSON.parse(init.body);
    return Response.json({ok:true});
  }})}};
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    // Same rule as Cloudflare Workers.
    if (init.redirect === 'error') throw new TypeError('Invalid redirect value');
    calls.push(String(url));
    const body = JSON.parse(init.body);
    return Response.json({confirmed: String(url).includes('//main-client-worker.creator-') && body.proof === proof});
  });
  const register = body => site.fetch(new Request('https://lumaris.test/api/lumaquiz/register', {
    method:'POST', body:JSON.stringify({code:'123456',...body})
  }),env);
  assert.equal((await register({username:'creator'})).status,403);
  assert.equal((await register({username:'evil.test/',proof})).status,403);
  assert.equal(calls.length,0);
  assert.equal((await register({username:'other',proof})).status,403);
  assert.equal(stored,undefined);
  assert.equal((await register({username:'creator',proof})).status,200);
  assert.equal(stored.username,'creator');
  assert.equal(calls.at(-1),'https://main-client-worker.creator-cloudflare-account.workers.dev/api/quiz/confirm');
});

test('session calls never use a redirect mode refused by Workers', async t => {
  t.mock.method(globalThis,'fetch',async (_,init)=>{
    if (init.redirect === 'error') throw new TypeError('Invalid redirect value');
    return Response.json({valid:true,username:'test',jwt:'demo',oneTimeToken:'ott',role:'student'});
  });
  const response = await site.fetch(request('/auth/session','test%3Aid'), {});
  assert.equal(response.status,200);
  assert.equal((await response.json()).valid,true);
});

test('home keeps the 3D story and the separate demo serves all responsive captures', async () => {
  const home = await (await site.fetch(request('/'), { ASSETS })).text();
  const tracks = home.split('<section data-track').slice(1);
  assert.deepEqual(tracks.map(track => track.match(/class="slide"/g).length), [4, 7]);
  assert.match(tracks[0], /id="scene"/);
  assert.match(tracks[1], /id="long-tube-scene"/);
  assert.doesNotMatch(home, /<section class="tour wrap" id="demo"/);
  assert.match(home, /class="app-showcase/);
  const demo = await (await site.fetch(request('/demo'), { ASSETS })).text();
  assert.match(demo, /<section class="tour wrap" id="demo"/);
  assert.match(demo, /class="demo-hero/);
  assert.doesNotMatch(demo, /data-track/);
  const asset = path => readFile(new URL('../src/frontend' + path, import.meta.url));
  for (const model of ['homepage', 'long-tube', '3d']) {
    const file = await asset('/assets/models/' + model + '.glb');
    assert.equal(file.toString('ascii', 0, 4), 'glTF');
    assert.equal(file.readUInt32LE(8), file.length);
  }
  const screens = [...demo.matchAll(/href="#demo-([a-z-]+)" data-caption="[^"]+"/g)].map(m => m[1]);
  assert.equal(new Set(screens).size, screens.length);
  for (const key of ['home','all','devoirs','subjects','subject','chapter','course','definitions',
                     'import','export','methods','flashcards-review','lumaquiz','timetable','tout']) {
    assert.ok(screens.includes(key), key);
  }
  assert.doesNotMatch(demo, /#demo-(ai|tools|notes)\b/);
  for (const key of screens) {
    for (const [size, width, height] of [['desktop',2320,1680],['mobile',1170,key==='tout'?4788:2532]]) {
      const file = await asset('/assets/preview/' + key + '-' + size + '.png');
      assert.equal(file.readUInt32BE(0), 0x89504e47);
      assert.deepEqual([file.readUInt32BE(16),file.readUInt32BE(20)], [width,height], key + ' ' + size);
    }
  }
});

test('the animated preview can load its isolated HTML page, and nothing else from that host', async () => {
  for (const path of ['/demo', '/account/demo/pages/parents']) {
    const response = await site.fetch(request(path), { ASSETS });
    assert.match(await response.text(), /data-film/);
    const policy = response.headers.get('content-security-policy');
    const directive = name => policy.split('; ').find(d => d.startsWith(name + ' '));
    assert.match(directive('frame-src'), /shared-assets\.lumaris\.fr\.eu\.org\/presentation\/film\/$/);
    assert.doesNotMatch(directive('script-src'), /shared-assets/);
  }
});

test('each tour link resolves to a public page and an existing section', async () => {
  const home = await (await site.fetch(request('/'), { ASSETS })).text();
  for (const [, path, id] of home.matchAll(/href="(\/[^"#]*)#([^"]+)"/g)) {
    const html = await (await site.fetch(request(path), { ASSETS })).text();
    if (id === 'methodes') {
      assert.equal(html.match(/data-group="methods"/g).length, 11);
    } else if (id.startsWith('demo-')) {
      assert.ok(html.includes('href="#' + id + '" data-caption='), id);
    } else assert.ok(html.includes('id="' + id + '"'), path + '#' + id);
  }
});

test('about is centered on the team, guide navigation is unique and the cookie notice is concise', async () => {
  const about = await (await site.fetch(request('/about-us'), { ASSETS })).text();
  assert.match(about, /L’équipe Lumaris/);
  assert.doesNotMatch(about, /<canvas|data-track|about-us\/script/);
  const home = await (await site.fetch(request('/'), { ASSETS })).text();
  const navbar = home.match(/<site-navbar[\s\S]*?<\/site-navbar>/)?.[0] || '';
  assert.equal((navbar.match(/href="\/how-it-works"/g) || []).length, 1);
  const notice = await readFile(new URL('../src/frontend/pages/privacy-notice.js', import.meta.url), 'utf8');
  assert.match(notice, /Cookies indispensables/);
  assert.match(notice, /Compris/);
  assert.doesNotMatch(notice, /Tout accepter|Refuser/);
});

test('private session changes require same-origin requests, with no sliding expiry',async t=>{
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({sessionId:'fixture'});});
  const remember = origin => site.fetch(new Request('https://lumaris.test/auth/remember',{
    method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({username:'example',oneTimeToken:'fixture'})
  }),{});
  assert.equal((await remember('https://other.test')).status,403);
  assert.equal(calls,0);
  const response = await remember('https://lumaris.test');
  assert.match(response.headers.get('set-cookie'),/HttpOnly; SameSite=Lax; Secure/);
  const notice = await site.fetch(request('/security'),{ASSETS});
  assert.match(notice.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(await notice.text(),/Confidentialité · RGPD/);
});

test('the account proxy accepts large bodies and drops internal headers',async t=>{
  let forwarded;
  t.mock.method(globalThis,'fetch',async req=>{forwarded=req;return Response.json({resp:{}});});
  const send = path => site.fetch(new Request('https://lumaris.test'+path,{
    method:'POST',body:'x'.repeat(9000),headers:{origin:'https://lumaris.test','content-length':'9000',
      cookie:'lumaris_session=secret','x-lumaris-client-ip':'192.0.2.1'}
  }),{});
  assert.equal((await send('/account/demo/api/files/upload')).status,200);
  assert.equal(forwarded.headers.get('cookie'),null);
  assert.equal(forwarded.headers.get('x-lumaris-client-ip'),null);
  assert.equal((await send('/auth/remember')).status,413);
});

test('both calculators can run under the account content policy',async()=>{
  const {calculate} = await import('../src/frontend/lib/calculator.js');
  assert.equal(calculate('2(3+4)−3²'.replace('²','^2')),5);
  assert.equal(calculate('cos(0)+√(9)'),4);
  assert.equal(calculate('2^3^2'),512);
  assert.equal(calculate('10^(2)'),100);
  assert.throws(()=>calculate('not a number'));
});

test('the public privacy contact is optional plain text, isolated from the HTML',async()=>{
  const response = await site.fetch(request('/security'),{ASSETS,PUBLIC_PRIVACY_NOTICE:'Équipe <exemple> & $&'});
  const html = await response.text();
  assert.match(html, /id="privacy-contact">Équipe &lt;exemple&gt; &amp; \$&amp;<\/p>/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.match(html,/Adresse e-mail/);
  assert.match(html,/Identifiant de compte/);
});

test('apple-app-site-association enables universal links for LumaQuiz',async()=>{
  const response = await site.fetch(request('/.well-known/apple-app-site-association'),{ASSETS});
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/^application\/json/);
  const data = await response.json();
  const detail = data?.applinks?.details?.[0];
  assert.ok(detail?.appIDs?.includes('Q52JTDXG79.com.danielersen.lumaris'));
  assert.ok(detail?.components?.some(c=>c['/']==='/lumaquiz'));
});
