import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const root = new URL('../src/frontend/', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

test('Luma listens on opening, buffers while locked, never records over speech, and mute skips speech', async t => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  const calls = { turns: 0, speak: 0, savedMute: null };
  const html = (await read('account-pages/luma/index.html'))
    .replace('data-auth-pending', '')
    .replace('<script type="module" blocking="render" src="/account-pages/init-auth.js"></script>', '');

  await page.addInitScript(() => {
    const nativeTimeout = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => nativeTimeout(callback, delay === 3000 ? 400 : delay, ...args);
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: undefined });
    Object.defineProperty(window, 'webkitAudioContext', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }),
    } });
    window.__recognitions = [];
    window.SpeechRecognition = class {
      constructor() { window.__recognitions.push(this); }
      start() { this.onstart?.(); }
      abort() { this.onend?.(); }
      stop() { this.onend?.(); }
      emit(text) {
        const result = [];
        result[0] = { transcript: text };
        result.isFinal = true;
        this.onresult?.({ results: [result] });
      }
    };
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    const queue = [];
    let speaking = false;
    window.__speechQueue = queue;
    window.__finishLumaSpeech = () => {
      const utterance = queue.shift();
      if (!utterance) return;
      speaking = queue.length > 0;
      utterance.onend?.();
    };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
      get speaking() { return speaking; },
      get pending() { return queue.length > (speaking ? 1 : 0); },
      getVoices: () => [],
      speak(utterance) {
        queue.push(utterance);
        if (!speaking) { speaking = true; utterance.onstart?.(); }
      },
      cancel() { queue.length = 0; speaking = false; },
    } });
  });

  await page.route('https://lumaris.test/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/__luma-test') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/lib/auth.js') return route.fulfill({ contentType: 'text/javascript', body: 'export async function authedFetch(path, options) { return fetch(path, options); }' });
    if (url.pathname === '/lib/luma-voice.js') return route.fulfill({ contentType: 'text/javascript', body: await read('lib/luma-voice.js') });
    if (url.pathname === '/lib/local-voice.js') return route.fulfill({ contentType: 'text/javascript', body: await read('lib/local-voice.js') });
    if (url.pathname === '/lib/speech-text.js') return route.fulfill({ contentType: 'text/javascript', body: await read('lib/speech-text.js') });
    if (url.pathname === '/lib/select.js') return route.fulfill({ contentType: 'text/javascript', body: '' });
    if (url.pathname === '/api/luma/speak') { calls.speak++; return route.fulfill({ status: 503, json: { error: 'luma_unavailable' } }); }
    if (url.pathname === '/navbar.js' || url.pathname === '/styles/sidebar.css' || url.pathname === '/styles/block.css') return route.fulfill({ body: '' });
    if (url.pathname === '/account-pages/luma/style.css') return route.fulfill({ contentType: 'text/css', body: await read('account-pages/luma/style.css') });
    if (url.pathname === '/account-pages/luma/script.js') return route.fulfill({ contentType: 'text/javascript', body: await read('account-pages/luma/script.js') });
    if (url.pathname === '/account-pages/luma/galaxy.js') return route.fulfill({ contentType: 'text/javascript', body: await read('account-pages/luma/galaxy.js') });
    if (url.pathname === '/api/luma/history') return route.fulfill({ json: { messages: [] } });
    if (url.pathname === '/api/settings/workspace' && route.request().method() === 'GET') return route.fulfill({ json: { prefs: {} } });
    if (url.pathname === '/api/settings/workspace' && route.request().method() === 'PUT') {
      calls.savedMute = JSON.parse(route.request().postData() || '{}').value;
      return route.fulfill({ json: { saved: ['luma.voice.muted'] } });
    }
    if (url.pathname === '/api/luma/turn') {
      calls.turns++;
      return route.fulfill({ json: { text: 'Réponse de Luma.' } });
    }
    return route.fulfill({ status: 404, json: { error: 'Unexpected test request' } });
  });

  await page.goto('https://lumaris.test/__luma-test');
  await page.waitForFunction(() => window.__recognitions.length === 1);
  assert.equal(await page.locator('#talk-button').count(), 0, 'the microphone button is gone');
  assert.equal(await page.locator('#write-policy-toggle').count(), 0, 'settings open from a single button');

  const orbit = page.locator('#luma-orbit');
  const orbitBounds = await orbit.boundingBox();
  await page.mouse.move(orbitBounds.x + orbitBounds.width / 2, orbitBounds.y + orbitBounds.height / 2);
  await page.mouse.down();
  await page.waitForFunction(() => document.querySelector('#luma-orbit').classList.contains('is-pressed'));
  await page.mouse.up();
  await page.waitForFunction(() => !document.querySelector('#luma-orbit').classList.contains('is-pressed'));
  // Touching the galaxy pauses the microphone, touching it again resumes.
  await page.waitForFunction(() => document.querySelector('#luma-phase').textContent.includes('MICRO EN PAUSE'));
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(() => window.__recognitions.length === 2);

  await page.locator('#lock-toggle').click();
  await page.evaluate(() => window.__recognitions.at(-1).emit('Garde ces notes'));
  await page.waitForFunction(() => window.__recognitions.length === 3);
  assert.equal(calls.turns, 0, 'locked listening must not create an assistant turn');
  assert.equal(await page.locator('#lock-toggle').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#luma-listen-preview').textContent(), /Garde ces notes/);

  await page.locator('#lock-toggle').click();
  await page.waitForFunction(() => document.querySelectorAll('.luma-message.assistant').length === 1);
  await page.waitForFunction(() => window.__speechQueue.length === 1);
  assert.equal(calls.turns, 1);
  assert.equal(await page.evaluate(() => window.__speechQueue[0].text), 'Réponse de Luma.', 'a short request has no announcement');
  assert.equal(await page.evaluate(() => window.__recognitions.length), 3, 'the microphone stays closed while Luma speaks');
  await page.evaluate(() => window.__finishLumaSpeech());
  await page.waitForFunction(() => window.__recognitions.length === 4);

  await page.evaluate(() => window.__recognitions.at(-1).emit('Analyse mes notes du trimestre'));
  await page.waitForFunction(() => window.__speechQueue[0]?.text === 'Je vais analyser tes notes, un instant.');
  await page.evaluate(() => window.__finishLumaSpeech());
  await page.waitForFunction(() => window.__speechQueue[0]?.text === 'Réponse de Luma.');
  assert.equal(await page.evaluate(() => window.__recognitions.length), 4, 'the announcement does not open the microphone');
  await page.evaluate(() => window.__finishLumaSpeech());
  await page.waitForFunction(() => window.__recognitions.length === 5);
  assert.equal(calls.speak, 0, 'local voice must never request quota-backed server speech');

  await page.locator('#mute-toggle').click();
  await page.waitForTimeout(20);
  assert.equal(calls.savedMute, true);
  await page.evaluate(() => window.__recognitions.at(-1).emit('Ajoute un rappel'));
  await page.waitForFunction(() => document.querySelectorAll('.luma-message.assistant').length === 3);
  await page.waitForFunction(() => window.__recognitions.length >= 6);
  assert.equal(calls.turns, 3);
  assert.equal(await page.locator('#mute-toggle').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => window.__speechQueue.length), 0, 'muted replies must not enter speech synthesis');

  await page.locator('#mode-toggle').click();
  await page.locator('#chat-input').fill('Salut Luma');
  await page.locator('#chat-form button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#luma-phase').textContent === 'RÉPONSE PRÊTE');
});
