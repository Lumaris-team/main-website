import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { chromium } from 'playwright';
import './resolve.mjs';
const {default:site}=await import('../src/index.ts');

const root = new URL('../src/frontend/', import.meta.url);
const mime = {
  '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript', '.woff2':'font/woff2',
  '.glb':'model/gltf-binary', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp',
  '.svg':'image/svg+xml', '.webmanifest':'application/manifest+json'
};

async function serve(route) {
  const { pathname, origin } = new URL(route.request().url());
  if (origin !== 'https://lumaris.test') return route.abort();
  const publicPages = {
    '/':'pages/index.html', '/demo':'pages/demo/index.html',
    '/how-it-works':'pages/how-it-works/index.html', '/luma':'pages/luma/index.html', '/lumaquiz':'pages/lumaquiz/index.html',
    '/security':'pages/security/index.html', '/about-us':'pages/about-us/index.html',
  };
  const path = publicPages[pathname] || pathname.slice(1);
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
      await page.locator('.app-showcase').scrollIntoViewIfNeeded();
      assert.ok(await page.locator('.app-showcase').evaluate(el => el.getBoundingClientRect().top < innerHeight));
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
  const routes = new Set(['/how-it-works','/luma','/lumaquiz','/security','/about-us']);
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (!routes.has(path)) return serve(route);
    return route.fulfill({ path: new URL('pages' + path + '/index.html',root).pathname, contentType:'text/html' });
  });
  await page.goto('https://lumaris.test/');
  const nav = page.locator('site-navbar');
  const item = key => nav.locator('[data-route="' + key + '"]');
  await item('demo').waitFor();
  await item('demo').click();
  await page.waitForURL('**/demo');
  await page.locator('#demo').waitFor();
  assert.equal(await item('demo').getAttribute('aria-current'),'page');
  await item('luma').click();
  await page.waitForURL('**/luma');
  await page.locator('#luma-flow-title').waitFor();
  assert.equal(await item('luma').getAttribute('aria-current'),'page');
  for (const width of [1440,1261,1101,1061,881,390,320]) {
    await page.setViewportSize({width,height:844});
    const overflow = await nav.locator('.center-scroll').evaluate(el => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, 'navbar overflow at ' + width);
    if (width <= 880) {
      assert.notEqual(await item('guide').evaluate(el => getComputedStyle(el).display), 'none');
      assert.equal(await nav.locator('.center [data-route="lumaquiz"]').evaluate(el => getComputedStyle(el).display), 'none');
      assert.notEqual(await nav.locator('.right [data-mobile-route="lumaquiz"]').evaluate(el => getComputedStyle(el).display), 'none');
    }
  }
  await nav.locator('.more').click();
  await nav.locator('[data-mobile-route="lumaquiz"]').click();
  await page.waitForURL('**/lumaquiz');
  await item('guide').click();
  await page.waitForURL('**/how-it-works');
  await page.waitForFunction(() => document.querySelector('site-navbar').shadowRoot.querySelector('[data-route="guide"]')?.getAttribute('aria-current') === 'page');
  assert.ok(reveals.some(([path,animated]) => path === '/lumaquiz' && animated));
  await page.emulateMedia({reducedMotion:'reduce'});
  await item('home').click();
  await page.waitForURL('https://lumaris.test/');
  await item('demo').click();
  await page.waitForURL('**/demo');
  await page.locator('#demo').waitFor();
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
  assert.ok(previews.at(-1)?.endsWith('/assets/preview/chapter-desktop.png'));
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
    const headers = {'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,DELETE,PUT,OPTIONS','access-control-allow-headers':'*'};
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
        await item('home').click();
        await page.locator('#tab-home').waitFor();
        assert.equal(await page.locator('#tab-home').evaluate(el => getComputedStyle(el).animationName),'none');
        assert.equal(await item('tasks').count(), 0);
        assert.equal(await item('settings').count(), 0);
        assert.equal(await item('account').count(), 0);
        await page.emulateMedia({reducedMotion:'no-preference'});
        await navbar.locator('.more').click();
      }
      await navbar.locator('[data-action=logout]').click();
      await landing('/sign-in');
      assert.deepEqual(failures, []);
    });
  }
});

test('AI picker keeps provider IDs distinct, ignores stale quotas and refreshes after chat', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const models = [
    {id:'openai:gpt-example',provider:'openai',nativeId:'gpt-example',brand:'OpenAI',name:'GPT',categories:['basic']},
    {id:'openrouter:openai/gpt-example:free',provider:'openrouter',nativeId:'openai/gpt-example:free',brand:'OpenRouter',name:'GPT',categories:['basic'],limitSummary:'Contexte 8192 tokens'},
  ];
  let sent;
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  const headers = {'access-control-allow-origin':'*'};
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() !== 'OPTIONS' && url.hostname.endsWith('.workers.dev')) {
      const answer = resp => route.fulfill({headers,json:{resp}});
      if (url.pathname === '/api/ai/categories') return answer({availableModels:models,categorizedModels:{basic:models}});
      if (url.pathname === '/api/ai/quota') {
        if (url.searchParams.get('provider') === 'openai') {
          await paused;
          return answer({quotaSummary:'Autre fournisseur'});
        }
        assert.equal(url.searchParams.get('model'), models[1].nativeId);
        return answer({quotaSummary:sent ? '0 / 10 restants' : '1 / 10 restants'});
      }
      if (url.pathname === '/api/ai/chat') {
        sent = req.postDataJSON();
        return answer({ok:true,response:'Message reçu'});
      }
    }
    return serveAccount(route,'student');
  });
  await page.addInitScript(() => {
    window.turnstile = {render(_, options) { options.callback('sample'); return 1; }};
  });
  await page.goto('https://lumaris.test/sign-in');
  await page.fill('[name=username]', 'Camille');
  await page.fill('#password','sample');
  await page.click('#signin-form button[type=submit]');
  await page.waitForURL('https://lumaris.test/account/Camille/');
  await page.goto('https://lumaris.test/account/Camille/pages/ai');
  await page.locator('.ai-welcome').waitFor();
  assert.equal(await page.locator('.ai-suggestion').count(), 4);
  await page.locator('.ai-suggestion').first().click();
  assert.match(await page.inputValue('#prompt-input'), /dérivées/);
  for (const width of [320,390,680,681,768,900,1280]) {
    await page.setViewportSize({width,height:844});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `the chat layout must fit ${width}px`);
  }
  await page.setViewportSize({width:390,height:844});
  await page.selectOption('#company-select', 'OpenRouter');
  await page.locator('#consumption-display').filter({hasText:'1 / 10 restants'}).waitFor();
  release();
  assert.equal(await page.inputValue('#model-select'),models[1].id);
  await page.fill('#prompt-input', 'Bonjour');
  await page.click('#prompt-submit');
  await page.locator('.chat-message.ai .chat-avatar').waitFor();
  await page.locator('#consumption-display').filter({hasText:'0 / 10 restants'}).waitFor();
  assert.equal(sent.model,models[1].id);
  assert.match(await page.innerText('#consumption-display'),/Contexte 8192 tokens/);
  assert.deepEqual(errors,[]);
});

test('settings explore live limits independently from Workspace and LumaQuiz sends the exact grader', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:840},reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors = [];
  const catalogs = {
    anthropic:[{id:'claude-a',label:'Claude A'},{id:'claude-b',label:'Claude B',limitSummary:'Sortie 4000 tokens'}],
    gemini:[{id:'gemini-example',label:'Gemini'}]
  };
  let quiz;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() !== 'OPTIONS' && url.hostname.endsWith('.workers.dev')) {
      const answer = resp => route.fulfill({headers:{'access-control-allow-origin':'*'},json:{resp}});
      if (url.pathname === '/api/settings/ai-models') {
        return answer({models:catalogs[url.searchParams.get('provider')] || []});
      }
      if (url.pathname === '/api/ai/quota') return answer({quotaSummary:'Limites de '+url.searchParams.get('model')});
      if (url.pathname === '/api/quiz/create') {
        quiz = req.postDataJSON();
        return answer({code:'123456',fetch_key:'sample',title:'Quiz',questions_count:10});
      }
    }
    return serveAccount(route,'student');
  });
  await page.addInitScript(() => {
    window.turnstile = {render(_, options) { options.callback('sample'); return 1; }};
  });
  await page.goto('https://lumaris.test/sign-in');
  await page.fill('[name=username]', 'Camille');
  await page.fill('#password','sample');
  await page.click('#signin-form button[type=submit]');
  await page.waitForURL('https://lumaris.test/account/Camille/');
  const base = 'https://lumaris.test/account/Camille/pages/';
  await page.goto(base+'settings');
  await page.selectOption('#catalogProvider','anthropic');
  await page.fill('#catalogSearch','claude-b');
  await page.locator('#catalogQuota').filter({hasText:'Limites de claude-b'}).waitFor();
  assert.match(await page.innerText('#catalogQuota'),/Sortie 4000 tokens/);
  const plan = page.locator('#aiPrefsRoot [data-ctx=lesson]');
  await plan.locator('[data-action=add][data-provider=anthropic]').click();
  await plan.locator('select').last().selectOption('claude-b');
  await plan.locator('.model-quota').filter({hasText:'Limites de claude-b'}).waitFor();
  await page.goto(base+'workspace');
  await page.evaluate(async () => {
    const {openLumaQuizModal} = await import('/account/Camille/pages/workspace/lumaquiz.js');
    openLumaQuizModal({subject:{subject_id:1,subject_name:'Français'}});
  });
  await page.click('#lqGrader + .lum-select .lum-select-trigger');
  await page.click('#lqGrader + .lum-select [data-value=anthropic]');
  await page.selectOption('#lqGraderModel','claude-b');
  await page.locator('#lqGraderWrap .model-quota').filter({hasText:'Limites de claude-b'}).waitFor();
  await page.click('#lqCreate');
  await page.locator('.lq-code').waitFor();
  assert.equal(quiz.grader_provider,'anthropic');
  assert.equal(quiz.grader_model,'claude-b');
  assert.deepEqual(errors,[]);
});

test('JavaScript exercises run in isolation from the account',async t=>{
  const browser = await chromium.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage();
  await page.route('**/*',route=>serveAccount(route,'student'));
  await page.goto('https://lumaris.test/security');
  const output = await page.evaluate(async()=>{
    const {runExercise} = await import('/lib/code-runner.js');
    return await runExercise('console.log(2+3, typeof document, typeof sessionStorage)');
  });
  assert.equal(output,'5 undefined undefined');
});

test('privacy controls require a confirmed preference and support cleanup and revocation', async t=>{
  const browser = await chromium.launch();
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:840},reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const actions = [];
  page.on('dialog',dialog=>dialog.accept());
  await page.route('**/*',async route=>{
    const req = route.request();
    if (new URL(req.url()).pathname !== '/api/settings/privacy' || req.method()==='OPTIONS') {
      return serveAccount(route,'student');
    }
    const body = req.postDataJSON();
    actions.push([req.method(),body]);
    const resp = req.method()==='GET' ? {homeworkAI:false} : req.method()==='PUT' ? body :
      req.method()==='POST' ? {revoked:true} : {cleared:true};
    return route.fulfill({headers:{'access-control-allow-origin':'*'},json:{resp}});
  });
  await page.addInitScript(()=>{ window.turnstile = {render(_, options) {options.callback('sample');return 1;}}; });
  await page.goto('https://lumaris.test/sign-in');
  await page.fill('[name=username]', 'Camille');
  await page.fill('#password','sample');
  await page.click('#signin-form button[type=submit]');
  await page.waitForURL('https://lumaris.test/account/Camille/');
  await page.goto('https://lumaris.test/account/Camille/pages/settings');
  await page.click('[data-target=sec-backup]');
  assert.equal(await page.isChecked('#homeworkAI'),false);
  await page.check('#homeworkAI');
  await page.locator('#privacyStatus').filter({hasText:'activée'}).waitFor();
  await page.uncheck('#homeworkAI');
  await page.locator('#privacyStatus').filter({hasText:'désactivée'}).waitFor();
  await page.click('#clearSnapshot');
  await page.locator('#privacyStatus').filter({hasText:'effacée'}).waitFor();
  await page.click('#endAllSessions');
  await page.waitForURL('https://lumaris.test/sign-in');
  assert.deepEqual(actions.slice(1),[['PUT',{homeworkAI:true}],['PUT',{homeworkAI:false}],
    ['DELETE',{scope:'ed_snapshot'}],['POST',{scope:'all_sessions'}]]);
});

test('ED files use the local session for cloud and workspace access',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  let expire=false;
  await page.route('**/*',async route=>{
    const req=route.request(), path=new URL(req.url()).pathname;
    if(new URL(req.url()).hostname==='api.ecoledirecte.com'){
      const headers={'access-control-allow-origin':'https://lumaris.test','access-control-allow-credentials':'true',
        'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'content-type, x-token, x-version'};
      if(req.method()==='OPTIONS') return route.fulfill({status:204,headers});
      if(path.endsWith('/E/123/espacestravail.awp')) return route.fulfill({headers,json:{code:200,data:{espacesTravail:[{id:17,titre:'Arts <b>ED</b>',cloud:true,estMembre:true}]}}});
      if(path.endsWith('/cloud/E/123.awp')){
        if(expire) return route.fulfill({headers,status:200,json:{code:403,message:'Session expirée'}});
        await new Promise(resolve=>setTimeout(resolve,450));
        return route.fulfill({headers,json:{code:200,data:[]}});
      }
      if(path.endsWith('/cloud/W/17.awp')) return route.fulfill({headers,json:{code:200,data:[{id:'\\\\RNE\\\\W\\\\17\\\\doc',libelle:'Dessin.pdf',type:'file'}]}});
      return route.fulfill({headers,json:{code:200,data:[]}});
    }
    if(req.method()!=='GET'||!path.startsWith('/api/')) return serveAccount(route,'student');
    const headers={'access-control-allow-origin':'*'};
    return serveAccount(route,'student');
  });
  await page.addInitScript(()=>{window.turnstile={render(_,options){options.callback('sample');return 1;}};
    sessionStorage.setItem('lumaris_ed_local_'+location.origin,JSON.stringify({token:'local-ed-token',studentId:123,expiresAt:Date.now()+60000}));});
  await page.goto('https://lumaris.test/sign-in');
  await page.fill('[name=username]','Camille');
  await page.fill('#password','sample');
  await page.click('#signin-form button[type=submit]');
  await page.waitForURL('https://lumaris.test/account/Camille/');
  await page.goto('https://lumaris.test/account/Camille/pages/files');
  await page.click('[data-src=ed]');
  await page.click('[data-edv=workspaces]');
  await page.getByText('Arts <b>ED</b>',{exact:true}).click();
  await page.waitForTimeout(500);
  const file = page.getByText('Dessin.pdf',{exact:true});
  await file.waitFor();
  await page.setViewportSize({width:280,height:560});
  const name = page.locator('.file-block .file-name').first();
  const fileFits = await name.evaluate(el => {
    el.textContent = 'Dessin_' + 'illustrations'.repeat(7) + '.pdf';
    return el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 &&
      document.documentElement.scrollWidth <= innerWidth;
  });
  assert.equal(fileFits,true);
  assert.equal(await page.isVisible('#upload-btn'),false);
  expire=true;
  await page.click('[data-edv=cloud]');
  await page.getByText(/session ÉcoleDirecte a expiré/).waitFor();
});

test('Workspace combines marks and shows cancellations across the next three months',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const future = new Date();
  future.setDate(future.getDate() + 30);
  const futureDate = `${future.getFullYear()}-${String(future.getMonth()+1).padStart(2,'0')}-${String(future.getDate()).padStart(2,'0')}`;
  await page.route('**/*',async route=>{
    const req=route.request(), path=new URL(req.url()).pathname;
    if(req.method()!=='GET'||!path.startsWith('/api/ed/')) return serveAccount(route,'student');
    const headers={'access-control-allow-origin':'*'};
    const reply=resp=>route.fulfill({headers,json:{resp}});
    if(path==='/api/ed/grades') return reply({trimestre1:{Arts:[{note:'7,5',noteSur:10,coefficient:2,titre:'Dessin'}]}});
    if(path==='/api/ed/marks') return reply({marks:[
      {source:'ed',periode:'trimestre1',matiere:'Arts',note:'7,5',note_sur:10,coefficient:2},
      {source:'manual',mark_id:4,periode:'trimestre1',matiere:'Arts',note:'0',note_sur:20,coefficient:1}
    ]});
    if(path==='/api/ed/timetable') return reply({_mirror:true,semaineA:{lundi:[
      {libelle:'Dessin',isAnnule:true,horaireDebut:'09:15',horaireFin:'10:15'}
    ]},semaineB:{lundi:[]},cancelledNext3Months:[{
      date:futureDate,horaireDebut:'13:10',horaireFin:'14:05',subject:'Physique',salle:'B204',isAnnule:true
    }],timetable_at:new Date().toISOString()});
    return serveAccount(route,'student');
  });
  await page.addInitScript(()=>{window.turnstile={render(_,options){options.callback('sample');return 1;}}});
  await page.goto('https://lumaris.test/sign-in');
  await page.fill('[name=username]','Camille');
  await page.fill('#password','sample');
  await page.click('#signin-form button[type=submit]');
  await page.waitForURL('https://lumaris.test/account/Camille/');
  await page.goto('https://lumaris.test/account/Camille/pages/workspace');
  await page.click('[data-section=notes]');
  const arts=page.locator('#notes-trimestre1 .ws-note-subject');
  await arts.waitFor();
  assert.match(await arts.locator('.ws-note-avg').textContent(),/10,00/);
  assert.match(await arts.locator('.ws-note-count').textContent(),/2\/2/);
  await page.setViewportSize({width:280,height:560});
  assert.equal(await arts.evaluate(el => document.documentElement.scrollWidth <= innerWidth && el.scrollWidth <= el.clientWidth + 1),true);
  await page.click('[data-section=timetable]');
  const course=page.locator('#timetableView .ws-tt-course.is-cancelled');
  await course.waitFor({state:'attached'});
  assert.match(await course.textContent(),/Dessin/);
  const futureCancellation=page.locator('#timetableView .ws-tt-cancellations');
  await futureCancellation.waitFor();
  assert.match(await futureCancellation.textContent(),/Physique/);
  assert.match(await futureCancellation.textContent(),/13:10–14:05/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.doesNotMatch(await page.locator('#timetableView').textContent(),/Ancien cours/);
});

test('all story frames leave room for the navbar, the model and the controls after resizing', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion:'no-preference' });
  await page.addInitScript(() => { window.WebGL2RenderingContext = undefined; });
  await page.route('**/*', serve);
  await page.goto('https://lumaris.test/');
  await page.waitForSelector('#scene.rendered');
  for (const [width, height] of [[320,568], [568,320], [280,510], [820,540], [1920,360], [320,240], [390,844]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(() => document.fonts.ready);
    const results = await page.evaluate(async () => {
      const story = document.querySelector('.story');
      const view = story.querySelector('.story-viewport');
      const next = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await next();
      const slides = [...story.querySelectorAll('.slide')];
      if (story.classList.contains('linear')) {
        return {flow: true, visible: slides.filter(s => !s.closest('[inert]') && s.checkVisibility({visibilityProperty:true})).length};
      }
      const top = document.querySelector('site-navbar').getBoundingClientRect().bottom;
      const stride = (story.offsetHeight - view.offsetHeight) / slides.length;
      const issues = [];
      for (const [i, slide] of slides.entries()) {
        scrollTo(0, Math.ceil(stride * (i + .01)));
        await next();
        const shell = slide.closest('[data-track]');
        const rail = shell.querySelector('.rail').getBoundingClientRect();
        const rect = slide.getBoundingClientRect();
        if (slide.closest('[inert]') || rect.top < top || rect.bottom > rail.top + 1 ||
            rect.left < 0 || rect.right > innerWidth || rail.bottom > innerHeight + 1 ||
            !slide.querySelector('.kicker').offsetHeight) issues.push(i);
        if (getComputedStyle(story).getPropertyValue('--stack').trim() === '1' &&
            shell.querySelector('.stage').getBoundingClientRect().bottom > rect.top + 1) issues.push('model ' + i);
      }
      scrollTo(0,0);
      await next();
      return {flow:false, issues};
    });
    assert.deepEqual(results, height === 240 ? {flow:true,visible:10} : {flow:false,issues:[]}, width+' × '+height);
  }
});

test('public, student and parent pages fit narrow, short and zoomed-out viewports', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const role of ['student','parent']) {
    const page = await browser.newPage({reducedMotion:'reduce', deviceScaleFactor:.75});
    page.setDefaultTimeout(6000);
    await page.route('**/*', route => serveAccount(route, role));
    await page.addInitScript(() => {
      window.turnstile = {render(container, options) {
        const widget = document.createElement('div');
        widget.style.flex = '0 0 ' + (options.size === 'compact' ? 150 : 300) + 'px';
        widget.style.height = options.size === 'compact' ? '140px' : '65px';
        container.appendChild(widget);
        options.callback('sample');
        return 1;
      }};
      window.WebGL2RenderingContext = undefined;
    });
    const check = async path => {
      await page.goto('https://lumaris.test'+path);
      await page.waitForSelector('site-navbar:defined');
      if (path === '/sign-in') await page.waitForSelector('.turnstile-container > div');
      await page.evaluate(() => document.fonts.ready);
      for (const [width,height] of [[280,580],[667,320],[1024,650],[3440,1080]]) {
        await page.setViewportSize({width,height});
        const problems = await page.evaluate(async () => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const root = document.documentElement;
          const problems = [];
          if (root.scrollWidth > root.clientWidth + 1) problems.push('page');
          const menu = document.querySelector('site-navbar').shadowRoot.querySelector('.center-scroll');
          if (menu.scrollWidth > menu.clientWidth + 1) problems.push('navbar');
          if (!document.body.classList.contains('home')) {
            const bg = getComputedStyle(root, '::before');
            if (bg.position !== 'fixed' || parseFloat(bg.width) < root.clientWidth ||
                parseFloat(bg.height) < innerHeight || bg.backgroundImage === 'none') problems.push('backdrop');
          }
          for (const el of document.querySelectorAll('h1,h2,h3,p,.etpl-title,.etpl-desc,.ws-seg,.all-card,.turnstile-container > div')) {
            if (!el.clientWidth || el.closest('[inert]')) continue;
            const r = el.getBoundingClientRect();
            if (r.left < -1 || r.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2)
              problems.push((el.className || el.tagName)+' <'+el.textContent.trim().slice(0,36)+'> '+el.scrollWidth+'/'+el.clientWidth);
          }
          return problems;
        });
        assert.deepEqual(problems, [], path+' '+width+' × '+height);
      }
    };
    if (role === 'student') {
      for (const path of ['/','/demo','/security','/lumaquiz','/how-it-works','/about-us','/sign-up']) await check(path);
    }
    if (role === 'parent') await page.setViewportSize({width:280,height:580});
    await check('/sign-in');
    await page.fill('[name=username]', 'Camille');
    await page.fill('#password','sample');
    await page.click('#signin-form button[type=submit]');
    await page.waitForURL('**/account/Camille/**');
    if (role === 'parent') await check('/account/Camille/pages/parents/');
    else {
      await check('/account/Camille/');
      for (const path of ['all','workspace','tools','ai','files','settings','websites','account'])
        await check('/account/Camille/pages/'+path);
    }
    await page.close();
  }
});

test('chapter graph and translation tools load, calculate, save, export and respect the configured Gemini path',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1366,height:900},reducedMotion:'reduce'});
  t.after(()=>page.close());
  page.setDefaultTimeout(7500);
  const failures=[],apiCalls=[];
  page.on('pageerror',error=>failures.push(error.message));
  page.on('console',message=>{if(message.type()==='error'&&!message.text().startsWith('Failed to load resource:'))failures.push(message.text());});
  let graphs=[];
  let translationConfig={provider:'gemini',model:'gemini-test',target:'fr'};
  const subject={subject_id:1,subject_name:'Mathématiques',is_foreign_language:0,has_readings:0};
  const chapter={lesson_id:2,subject_id:1,lesson_name:'Dérivation',lesson_description:'Fonctions dérivables et tangentes',body:JSON.stringify({generated:'Pour f(x)=x², calculer f′(x) et interpréter le résultat.'})};
  await page.addInitScript(()=>{
    window.turnstile={render(_,options){options.callback('sample');return 1;}};
    window.LanguageDetector={async create(){return {async detect(){return [{detectedLanguage:'en',confidence:.99}]},destroy(){}};}};
  });
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.hostname.endsWith('.workers.dev')) {
      const headers={'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,DELETE,PUT,OPTIONS','access-control-allow-headers':'*'};
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
      if(url.pathname==='/api/login') {
        const payload=Buffer.from(JSON.stringify({role:'student',exp:Date.now()/1000+3600})).toString('base64url');
        return route.fulfill({headers,json:{jwt:'sample.'+payload+'.test',oneTimeToken:'sample',role:'student'}});
      }
      let body={};try{body=request.postDataJSON()||{};}catch{}
      apiCalls.push({path:url.pathname,method:request.method(),body});
      if(url.pathname==='/api/subjects/list')return route.fulfill({headers,json:{resp:{tables:{tasks:[]},subjects:[subject],chapters:[chapter],trash_chapters:[]}}});
      if(url.pathname==='/api/subjects/graphs/list')return route.fulfill({headers,json:{resp:{graphs}}});
      if(url.pathname==='/api/subjects/graphs/save') {
        const entry={id:body.id||'graph-1',revision:'revision-'+(graphs.length+1),updated:new Date().toISOString(),document:body.document};
        graphs=[entry,...graphs.filter(old=>old.id!==entry.id)];
        return route.fulfill({headers,json:{resp:{graphs,id:entry.id}}});
      }
      if(url.pathname==='/api/subjects/graphs/delete') {
        graphs=graphs.filter(entry=>entry.id!==body.id);
        return route.fulfill({headers,json:{resp:{graphs,deleted:true}}});
      }
      if(url.pathname==='/api/settings/workspace'&&request.method()==='GET')return route.fulfill({headers,json:{resp:{prefs:{'translation.config':{value:translationConfig}}}}});
      if(url.pathname==='/api/settings/workspace'&&request.method()==='PUT'){if(body.setting==='translation.config')translationConfig=body.value;return route.fulfill({headers,json:{resp:{saved:[body.setting]}}});}
      if(url.pathname==='/api/ai/translate')return route.fulfill({headers,json:{resp:{ok:true,translation:'La fonction est dérivable et sa tangente est définie.'}}});
      if(url.pathname==='/api/settings/ai-models')return route.fulfill({headers,json:{resp:{models:[{id:'gemini:gemini-test',nativeId:'gemini-test',label:'Gemini Test'}]}}});
      return route.fulfill({headers,json:{resp:{tables:{tasks:[]},subjects:[subject],chapters:[chapter],trash_chapters:[]}}});
    }
    if(url.hostname==='shared-assets.lumaris.fr.eu.org'&&url.pathname.startsWith('/icons/'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>'});
    if(url.origin!=='https://lumaris.test')return route.abort();
    if(url.pathname.startsWith('/auth/'))return route.fulfill({json:{ok:true,valid:false}});
    const ASSETS={async fetch(req){const path=new URL(req.url).pathname;const asset=new URL(path.slice(1)+(path.endsWith('/')?'index.html':''),root);return new Response(await readFile(asset),{headers:{'content-type':mime[extname(asset.pathname)]||'application/octet-stream'}});}};
    const response=await site.fetch(new Request(url),{ASSETS});
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
  });
  await page.goto('https://lumaris.test/sign-in');
  await page.fill('[name=username]','Camille');await page.fill('#password','sample');await page.click('#signin-form button[type=submit]');
  await page.waitForURL('https://lumaris.test/account/Camille/');
  await page.goto('https://lumaris.test/account/Camille/pages/workspace');
  await page.waitForSelector('[data-section="subjects"]');
  await page.click('[data-section="subjects"]');
  await page.locator('.ws-subject-card[data-id="1"]').click();
  await page.locator('.ws-task.ws-chapter[data-id="2"]').click();
  await page.locator('.ws-dashboard-action[data-tool="graph"]').click();
  await page.locator('.gg-dialog').waitFor();
  assert.match(await page.locator('[data-status]').innerText(),/Modèle de départ/);
  for(const [width,height] of [[390,844],[320,568],[667,320],[1366,900]]){
    await page.setViewportSize({width,height});
    const bounds=await page.locator('.gg-dialog').evaluate(async dialog=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const rect=dialog.getBoundingClientRect();return {left:rect.left,right:rect.right,width:rect.width,canvas:dialog.querySelector('canvas').getBoundingClientRect().width,scrollWidth:document.documentElement.scrollWidth,innerWidth};});
    assert.ok(bounds.left>=-1&&bounds.right<=width+1&&bounds.canvas>0&&bounds.scrollWidth<=width+1,`grapheur ${width} × ${height} ${JSON.stringify(bounds)}`);
  }
  await page.setViewportSize({width:1366,height:900});
  assert.ok(await page.locator('.gg-canvas-wrap canvas').evaluate(canvas=>canvas.width>0&&canvas.height>0));
  await page.locator('[data-k="title"]').fill('Dérivée et tangente');
  await page.locator('[data-k="description"]').fill('Étude d’une fonction composée.');
  await page.locator('[data-s="expr"]').fill('min(x^2;3)');
  await page.locator('[data-k="derivative"]').uncheck();
  await page.locator('[data-k="derivative"]').check();
  await page.locator('[data-action="save"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-saved] option[value="graph-1"]'));
  assert.equal(graphs[0].document.title,'Dérivée et tangente');
  assert.equal(graphs[0].document.series[0].expr,'min(x^2;3)');
  const downloadPromise=page.waitForEvent('download');await page.locator('[data-action="export"]').click();
  const download=await downloadPromise;assert.match(download.suggestedFilename(),/derivee.*tangente.*lumaris-graph\.json$/i);
  const exported=await readFile(await download.path());
  await page.locator('[data-file]').setInputFiles({name:'etude.lumaris-graph.json',mimeType:'application/json',buffer:exported});
  await page.waitForTimeout(100);
  const importDebug=await page.locator('.gg-dialog').evaluate(el=>({status:el.querySelector('[data-status]')?.innerText,fileCount:el.querySelector('[data-file]')?.files.length,fileName:el.querySelector('[data-file]')?.files[0]?.name}));
  assert.match(importDebug.status,/importé en brouillon/,JSON.stringify(importDebug));
  await page.locator('[data-action="save"]').click();
  await page.locator('.gg-dialog .gg-close').click();
  await page.locator('.ws-dashboard-action[data-tool="translator"]').click();
  await page.locator('.gt-dialog').waitFor();
  for(const [width,height] of [[390,844],[320,568],[1366,900]]){
    await page.setViewportSize({width,height});
    const bounds=await page.locator('.gt-dialog').evaluate(async dialog=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const rect=dialog.getBoundingClientRect();return {left:rect.left,right:rect.right,scrollWidth:document.documentElement.scrollWidth};});
    assert.ok(bounds.left>=-1&&bounds.right<=width+1&&bounds.scrollWidth<=width+1,`traducteur ${width} × ${height} ${JSON.stringify(bounds)}`);
  }
  assert.match(await page.locator('[data-input]').inputValue(),/calculer f′\(x\)/);
  assert.equal(await page.locator('[data-source]').inputValue(),'auto');
  await page.locator('[data-translate]').click();
  await page.waitForFunction(()=>document.querySelector('[data-output]')?.value.includes('fonction est dérivable'));
  const translation=apiCalls.find(call=>call.path==='/api/ai/translate');
  assert.ok(translation);assert.equal(translation.body.source,'en');assert.equal(translation.body.target,'fr');
  assert.equal(translation.body.text,await page.locator('[data-input]').inputValue());
  assert.match(await page.locator('[data-privacy]').innerText(),/transmis à Gemini/);
  await page.locator('.gt-dialog .gg-close').click();
  await page.goto('https://lumaris.test/account/Camille/pages/settings');
  await page.locator('#translationPrefs [data-provider]').waitFor();
  assert.equal(await page.locator('#translationPrefs [data-provider]').inputValue(),'gemini');
  assert.equal(await page.locator('#translationPrefs [data-model]').inputValue(),'gemini-test');
  await page.locator('#translationPrefs [data-provider]').selectOption('browser');
  await page.locator('#translationPrefs [data-target]').selectOption('it');
  await page.locator('#translationPrefs [data-save]').click();
  await page.waitForFunction(()=>document.querySelector('#translationPrefs [data-note]')?.innerText.includes('Réglages enregistrés'));
  assert.deepEqual(translationConfig,{provider:'browser',model:'gemini-test',target:'it'});
  assert.ok(apiCalls.some(call=>call.path==='/api/settings/workspace'&&call.method==='PUT'&&call.body.setting==='translation.config'));
  assert.deepEqual(failures,[]);
});
