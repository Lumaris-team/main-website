import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const frontend = fileURLToPath(new URL('../src/frontend/', import.meta.url));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

test('LumaQuiz can use the selected AI for one final individual report without written questions', async t => {
  let createPayload;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    response.setHeader('content-type', 'application/json');
    if (url.pathname === '/api/settings/ai-providers') {
      response.end(JSON.stringify({ resp: { providers: [{ provider_id: 'openrouter', name: 'OpenRouter', enabled: true }] } }));
      return;
    }
    if (url.pathname === '/api/settings/ai-models') {
      response.end(JSON.stringify({ resp: { models: [{ id: 'openrouter/test-model', label: 'Test model' }] } }));
      return;
    }
    if (url.pathname === '/api/ai/quota') {
      response.end(JSON.stringify({ resp: { quotaSummary: 'Quota de test' } }));
      return;
    }
    if (url.pathname === '/api/quiz/create') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      createPayload = JSON.parse(Buffer.concat(chunks).toString());
      response.end(JSON.stringify({ resp: { code: '123456', fetch_key: 'secret', title: 'Quiz test', questions_count: 10 } }));
      return;
    }
    if (url.pathname === '/test.html') {
      response.setHeader('content-type', 'text/html');
      response.end('<!doctype html><html><body><div id="modalRoot" hidden></div></body></html>');
      return;
    }
    const assetPath = resolve(frontend, `.${decodeURIComponent(url.pathname)}`);
    if (assetPath.startsWith(frontend) && extname(assetPath)) {
      try {
        response.setHeader('content-type', mime[extname(assetPath)] || 'application/octet-stream');
        response.end(await readFile(assetPath));
        return;
      } catch { /* return the normal 404 below */ }
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ error: 'not_found' }));
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  t.after(() => new Promise(resolveClose => server.close(resolveClose)));

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    sessionStorage.setItem('jwt_token', 'test-jwt');
    sessionStorage.setItem('jwt_exp', String(Math.floor(Date.now() / 1000) + 3600));
    sessionStorage.setItem('username', 'Camille');
    sessionStorage.setItem('one_time_token', 'test-token');
  });
  const address = server.address();
  await page.goto(`http://127.0.0.1:${address.port}/test.html`);
  await page.evaluate(async () => {
    const { openLumaQuizModal } = await import('/account-pages/workspace/lumaquiz.js');
    openLumaQuizModal({ subject: { subject_id: 5, subject_name: 'SVT' } });
  });
  await page.locator('#lqGraderModel option[value="openrouter/test-model"]').waitFor({ state: 'attached' });
  assert.equal(await page.isChecked('#lqReportEnabled'), false);
  await page.locator('#lqFormats input[value="written"]').uncheck();
  await page.locator('#lqReportEnabled').check();
  assert.equal(await page.locator('#lqGraderLabel').innerText(), 'IA du bilan individuel');
  await page.locator('#lqCreate').click();
  await page.locator('.lq-code').waitFor();

  assert.equal(createPayload.knowledge_report.enabled, true);
  assert.equal(createPayload.grader_provider, 'openrouter');
  assert.equal(createPayload.grader_model, 'openrouter/test-model');
  assert.equal(createPayload.formats.includes('written'), false);
});

test('the LumaQuiz creation client source exists', async () => {
  const source = await readFile(resolve(frontend, 'account-pages/workspace/lumaquiz.js'), 'utf8');
  assert.match(source, /knowledge_report\s*=\s*\{\s*enabled:/);
});
