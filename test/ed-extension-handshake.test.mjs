import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src/frontend/account-pages/workspace/ed-connect.js', import.meta.url), 'utf8');
const start = source.indexOf('export function pingEdExtension');
const end = source.indexOf('\nfunction parseBridgeDetail', start);
assert.ok(start >= 0 && end > start, 'pingEdExtension function is present');
const functionSource = source.slice(start, end).replace('export function', 'function');

function makeWindow() {
  const listeners = new Map();
  return {
    __LUMARIS_ED_CONNECT: { version: 'stale', gtkAuto: true },
    addEventListener(name, fn) { listeners.set(name, [...(listeners.get(name) || []), fn]); },
    removeEventListener(name, fn) { listeners.set(name, (listeners.get(name) || []).filter((item) => item !== fn)); },
    dispatchEvent(event) { for (const fn of listeners.get(event.type) || []) fn(event); return true; },
  };
}

function loadPing(window, document) {
  class CustomEvent {
    constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
  }
  const parseBridgeDetail = (detail) => {
    if (typeof detail !== 'string') return detail && typeof detail === 'object' ? detail : null;
    try { return JSON.parse(detail); } catch { return null; }
  };
  const context = { window, document, CustomEvent, setTimeout, clearTimeout, Date, Math, parseBridgeDetail };
  vm.runInNewContext(`${functionSource}\nglobalThis.runPing = pingEdExtension;`, context);
  return context.runPing;
}

test('verification requires a live response even when an old marker claims the extension exists', async () => {
  const window = makeWindow();
  const document = { documentElement: { removeAttribute() {} } };
  window.addEventListener('lumaris-ed-connect-ping', (event) => {
    const info = { version: '1.1.3', gtkAuto: true, browser: 'chrome', challenge: event.detail };
    window.dispatchEvent({ type: 'lumaris-ed-connect-ready', detail: JSON.stringify(info) });
  });
  const ping = loadPing(window, document);
  const result = await ping(50);
  assert.equal(result.version, '1.1.3');
  assert.equal(result.challenge, undefined);
  assert.equal(window.__LUMARIS_ED_CONNECT.version, '1.1.3');
});

test('verification clears a stale marker when no content script answers', async () => {
  const window = makeWindow();
  let removed = false;
  const document = { documentElement: { removeAttribute(name) { if (name === 'data-lumaris-ed-connect') removed = true; } } };
  const result = await loadPing(window, document)(5);
  assert.equal(result, null);
  assert.equal(window.__LUMARIS_ED_CONNECT, null);
  assert.equal(removed, true);
});
