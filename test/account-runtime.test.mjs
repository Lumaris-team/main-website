import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src/frontend/account-runtime.js', import.meta.url), 'utf8');

function runRuntime(path, username = '') {
  const window = {
    location: new URL(`https://lumaris.test${path}`),
    history: {
      state: null,
      replaceState(_state, _title, url) {
        window.location = new URL(url, window.location);
      },
    },
    fetch: async () => new Response(),
  };
  vm.runInNewContext(source, {
    window,
    document: { addEventListener() {} },
    sessionStorage: { getItem: (key) => key === 'username' ? username : null },
    URL,
    Request,
  });
  return window;
}

test('restores the account URL after a static account-page redirect', () => {
  const window = runRuntime('/account-pages/workspace/?tab=tasks#all', 'demo');
  assert.equal(window.__ACCOUNT_BASE_PATH__, '/account/demo');
  assert.equal(window.__ACCOUNT_API_BASE__, '/api/u/demo');
  assert.equal(window.location.pathname, '/account/demo/pages/workspace/');
  assert.equal(window.location.search, '?tab=tasks');
  assert.equal(window.location.hash, '#all');
});

test('does not use a stored account name on public pages', () => {
  const window = runRuntime('/demo', 'daniel');
  assert.equal(window.__ACCOUNT_BASE_PATH__, '');
  assert.equal(window.location.pathname, '/demo');
});

test('the account URL takes precedence over a stale stored account name', () => {
  const window = runRuntime('/account/alex/pages/home/', 'demo');
  assert.equal(window.__ACCOUNT_BASE_PATH__, '/account/alex');
  assert.equal(window.location.pathname, '/account/alex/pages/home/');
});
