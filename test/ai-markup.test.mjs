import test from 'node:test';
import assert from 'node:assert/strict';
import { renderCourseMarkup } from '../src/frontend/account-pages/workspace/ai-markup.js';

test('course markup preserves inline and display LaTeX for KaTeX', () => {
  const html = renderCourseMarkup([
    'Soit \\(x \\in \\mathbb{R}\\).',
    '',
    '\\[',
    'x_{n+1}=\\frac{x_n+1}{2},\\qquad n\\in\\mathbb{N}',
    '\\]',
  ].join('\n'));
  assert.match(html, /class="ws-ai-math"[^>]*>x \\in \\mathbb\{R\}/);
  assert.match(html, /class="ws-ai-math-block"[^>]*>x_\{n\+1\}=\\frac\{x_n\+1\}\{2\}/);
  assert.match(html, /n\\in\\mathbb\{N\}/);
});

test('course math stays escaped and long display formulas use a scrollable block', async () => {
  const html = renderCourseMarkup('\\[\\text{<script>} \\subseteq \\mathbb{R}\\]');
  assert.match(html, /ws-ai-math-block/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  const css = await (await import('node:fs/promises')).readFile(
    new URL('../src/frontend/account-pages/workspace/style.css', import.meta.url), 'utf8'
  );
  assert.match(css, /\.ws-ai-math-block\.katex-rendered\s*\{[^}]*overflow-x:\s*auto/s);
});
