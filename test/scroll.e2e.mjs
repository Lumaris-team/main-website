import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium } from 'playwright';
import site from '../src/index.ts';

const root = new URL('../src/frontend/', import.meta.url);
const mime = {
  '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript', '.woff2':'font/woff2',
  '.glb':'model/gltf-binary', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp',
  '.svg':'image/svg+xml', '.webmanifest':'application/manifest+json'
};

async function serve(route) {
  const { pathname, origin } = new URL(route.request().url());
  if (origin !== 'https://lumaris.test') return route.abort();
  const path = pathname === '/' ? 'pages/index.html' : pathname.slice(1);
  const asset = new URL(path, root);
  if (!asset.href.startsWith(root.href)) return route.abort();
  return route.fulfill({ contentType:mime[extname(path)], body:await readFile(asset) });
}

test('the galaxy and tube share one reversible, pinned scroll sequence', async t => {
  const browser = await chromium.launch({ args:['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  for (const [width, height, webgl] of [[1366,768,true],[390,844,true],[568,320,false]]) {
    await t.test(`${width} × ${height} / ${webgl ? 'WebGL' : 'Canvas'}`, async t => {
      const page = await browser.newPage({ viewport:{width,height}, reducedMotion:'no-preference' });
      t.after(() => page.close());
      page.setDefaultTimeout(7500);
      const failures = [];
      page.on('pageerror', error => failures.push(error.message));
      page.on('console', message => {
        if (message.type() === 'error') failures.push(message.text());
      });
      if (!webgl) await page.addInitScript(() => { window.WebGL2RenderingContext = undefined; });
      await page.route('**/*', serve);
      await page.goto('https://lumaris.test/');
      await page.waitForSelector('#scene.rendered');
      const stride = await page.evaluate(() =>
        (document.querySelector('.story').offsetHeight - document.querySelector('.story-viewport').offsetHeight) / 10);
      assert.ok(stride > 0);
      await page.mouse.wheel(0, Math.round(stride * 1.4));
      await page.waitForFunction(() => document.querySelectorAll('.slide')[1].matches('.current:not([inert])'));
      for (const position of [2.4,3.4,3.95,4.05,4.4,5.4,6.4,7.4,8.4,9.4,5.4,3.8,0]) {
        await page.evaluate(async top => {
          scrollTo(0, top);
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, stride * position);
        const info = await page.evaluate(() => {
          const active = document.querySelector('[data-track]:not([inert]) .slide.current');
          const frame = active.closest('.frame');
          return {
            index:[...document.querySelectorAll('.slide')].indexOf(active),
            offset:frame.getBoundingClientRect().top,
            controls:frame.querySelector('.rail').getBoundingClientRect().top,
            text:active.getBoundingClientRect().bottom
          };
        });
        assert.equal(info.index, Math.floor(position));
        assert.equal(info.offset, 0);
        if (position === 4.4) await page.waitForSelector('#long-tube-scene.rendered');
        if (position % 1 < .8) assert.ok(info.text <= info.controls + 1);
      }
      await page.evaluate(() => document.querySelector('#demo').scrollIntoView());
      assert.ok(await page.locator('#demo').evaluate(el => el.getBoundingClientRect().top < 120));
      assert.deepEqual(failures, []);
    });
  }
});

test('public navbar scrolls smoothly, tracks the section and keeps mobile navigation accessible', async t => {
  const browser = await chromium.launch({ args:['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{width:1366,height:768} });
  page.setDefaultTimeout(7500);
  const reveals = [];
  const failures = [];
  page.on('pageerror', e => failures.push(e.message));
  page.on('console', e => { if (e.type() === 'error') failures.push(e.text()); });
  await page.exposeFunction('recordPage', (path, animated) => reveals.push([path, animated]));
  await page.addInitScript(() => {
    window.addEventListener('pagereveal', e => window.recordPage(location.pathname, !!e.viewTransition));
  });
  const routes = new Set(['/how-it-works','/lumaquiz','/security']);
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (!routes.has(path)) return serve(route);
    return route.fulfill({ path: new URL('pages' + path + '/index.html',root).pathname, contentType:'text/html' });
  });
  await page.goto('https://lumaris.test/');
  const nav = page.locator('site-navbar');
  const item = key => nav.locator('[data-route="' + key + '"]');
  await item('demo').waitFor();
  await page.evaluate(() => {
    window.positions = [];
    window.addEventListener('scroll', () => window.positions.push(scrollY));
  });
  await item('demo').click();
  await page.waitForFunction(() => Math.abs(document.querySelector('#demo').getBoundingClientRect().top - 100) < 2);
  assert.ok(await page.evaluate(() => window.positions.length > 2));
  assert.equal(await item('demo').getAttribute('aria-current'),'page');
  for (const width of [1440,1261,1101,1061,881,390,320]) {
    await page.setViewportSize({width,height:844});
    const overflow = await nav.locator('.center-scroll').evaluate(el => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, 'navbar overflow at ' + width);
  }
  await nav.locator('.more').click();
  await nav.locator('[data-mobile-route="lumaquiz"]').click();
  await page.waitForURL('**/lumaquiz');
  await item('guide').click();
  await page.waitForURL('**/how-it-works#fonctionnalites');
  await page.waitForFunction(() => document.querySelector('site-navbar').getAttribute('current') === 'guide');
  assert.ok(reveals.some(([path,animated]) => path === '/lumaquiz' && animated));
  await page.emulateMedia({reducedMotion:'reduce'});
  await item('home').click();
  await page.waitForURL('https://lumaris.test/');
  await item('demo').click();
  assert.ok(await page.locator('#demo').evaluate(el => el.getBoundingClientRect().top < 120));
  assert.deepEqual(failures, []);
});

test('the public Workspace gallery opens deep links, switches views and zooms at both sizes', async t => {
  const browser = await chromium.launch({ args:['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{width:1366,height:900}, reducedMotion:'reduce' });
  page.setDefaultTimeout(7500);
  const failures = [];
  const previews = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('request', request => {
    if (request.url().includes('/assets/preview/')) previews.push(request.url());
  });
  await page.route('**/*', serve);
  await page.goto('https://lumaris.test/#demo-chapter');
  const screen = page.locator('.enlarge img');
  const group = page.locator('.demo-groups a[aria-current=true]');
  const check = async (name, mobile) => {
    const suffix = name + (mobile ? '-mobile.png' : '-desktop.png');
    await page.waitForFunction(suffix => {
      const img = document.querySelector('.enlarge img');
      return img.complete && img.naturalWidth && img.currentSrc.endsWith(suffix);
    }, suffix);
    assert.equal(await screen.evaluate(el => el.naturalWidth), mobile ? 1170 : 2320);
    assert.equal(new URL(page.url()).hash, '#demo-' + name);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  };
  await check('chapter', false);
  assert.equal(previews.length, 1);
  assert.equal(await group.innerText(), 'Chapitres');
  assert.ok(await page.locator('#demo').evaluate(el => Math.abs(el.getBoundingClientRect().top - 100) < 2));
  for (const width of [1366,390]) {
    const mobile = width === 390;
    await page.setViewportSize({width,height:844});
    for (const name of ['home','all','subjects','chapter','path','timetable','tout']) {
      await page.locator('.demo-groups [href="#demo-' + name + '"]').click();
      await check(name, mobile);
    }
    await page.locator('.demo-groups [href="#demo-path"]').click();
    await page.locator('.demo-views [href="#demo-methods"]').click();
    await check('methods', mobile);
    await screen.click();
    await page.locator('dialog[open]').waitFor();
    await page.keyboard.press('ArrowRight');
    await check('learn', mobile);
    await page.locator('dialog img').evaluate(img => img.decode());
    await page.locator('dialog .zoom').click();
    assert.ok(await page.locator('.viewer').evaluate(el => el.scrollWidth > el.clientWidth));
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({state:'hidden'});
    assert.equal(await group.innerText(), 'Révisions');
  }
  assert.deepEqual(failures, []);
});

// Exercise the actual account URL rewriting, session bootstrap and navbar.
// Authentication and data responses stay inside the browser test.
async function serveAccount(route, role) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.hostname.endsWith('.workers.dev')) {
    const headers = {'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'*'};
    if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers});
    if (url.pathname === '/api/login') {
      const payload = Buffer.from(JSON.stringify({role,exp:Date.now()/1000+3600})).toString('base64url');
      return route.fulfill({headers,json:{jwt:'sample.'+payload+'.test',oneTimeToken:'sample',role}});
    }
    return route.fulfill({headers,json:{resp:{tables:{tasks:[]}, subjects:[{subject_id:1,subject_name:'Français'}],chapters:[]}}});
  }
  if (url.origin !== 'https://lumaris.test') return route.abort();
  if (url.pathname.startsWith('/auth/')) return route.fulfill({json:{ok:true,valid:false}});
  const ASSETS = {async fetch(req) {
    const path = new URL(req.url).pathname;
    const asset = new URL(path.slice(1) + (path.endsWith('/') ? 'index.html' : ''), root);
    return new Response(await readFile(asset), {headers:{'content-type':mime[extname(asset.pathname)] || 'application/octet-stream'}});
  }};
  const res = await site.fetch(new Request(url),{ASSETS});
  return route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())});
}

test('student and parent navigation animates sign-in, account pages, tabs and sign-out', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [role, width] of [['student',1366], ['parent',390]]) {
    await t.test(role, async t => {
      const page = await browser.newPage({viewport:{width,height:844},reducedMotion:'no-preference'});
      t.after(() => page.close());
      page.setDefaultTimeout(5000);
      const failures = [];
      page.on('pageerror', error => failures.push(error.message));
      await page.route('**/*', route => serveAccount(route, role));
      await page.addInitScript(() => {
        window.turnstile = {render(_, options) { options.callback('sample'); return 1; }};
        addEventListener('pagereveal', async event => {
          if (!event.viewTransition) return;
          await event.viewTransition.ready;
          window.transitionInfo = {
            duration: getComputedStyle(document.documentElement,'::view-transition-new(root)').animationDuration,
            ready: !document.documentElement.hasAttribute('data-auth-pending')
          };
        });
      });
      const landing = async path => {
        await page.waitForURL('https://lumaris.test'+path);
        await page.waitForFunction(() => window.transitionInfo);
        assert.deepEqual(await page.evaluate(() => window.transitionInfo),{duration:'0.32s',ready:true});
      };
      const navbar = page.locator('site-navbar');
      const item = name => navbar.locator('[data-route="'+name+'"]');
      await page.goto('https://lumaris.test/sign-in');
      await page.fill('[name=username]', 'Camille');
      await page.fill('#password','sample');
      await page.click('#signin-form button[type=submit]');
      if (role === 'student') {
        await landing('/account/Camille/');
        await item('all').click();
        await landing('/account/Camille/pages/all');
        await page.locator('.all-card[href$="/pages/workspace"]').click();
        await landing('/account/Camille/pages/workspace');
        await page.click('[data-section=subjects]');
        await page.locator('.ws-subject-card[data-id="1"]').waitFor();
        assert.ok(await page.locator('#listPane').evaluate(el => el.getAnimations().length > 0));
        await page.emulateMedia({reducedMotion:'reduce'});
        await page.click('[data-section=tasks]');
        assert.equal(await page.locator('#listPane').evaluate(el => el.getAnimations().length),0);
        await page.emulateMedia({reducedMotion:'no-preference'});
      } else {
        await landing('/account/Camille/pages/parents/');
        await item('notes').click();
        await page.locator('#tab-notes').waitFor();
        assert.ok(page.url().endsWith('/parents/#notes'));
        assert.equal(await page.locator('#tab-notes').evaluate(el => getComputedStyle(el).animationName),'lumaris-enter');
        await page.emulateMedia({reducedMotion:'reduce'});
        await item('tasks').click();
        await page.locator('#tab-tasks').waitFor();
        assert.equal(await page.locator('#tab-tasks').evaluate(el => getComputedStyle(el).animationName),'none');
        await page.emulateMedia({reducedMotion:'no-preference'});
        await navbar.locator('.more').click();
      }
      await navbar.locator('[data-action=logout]').click();
      await landing('/sign-in');
      assert.deepEqual(failures, []);
    });
  }
});
