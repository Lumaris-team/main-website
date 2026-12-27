import { logWarn } from "/lib/log.js";

// KaTeX rendering for .ws-ai-math / .ws-ai-math-block elements produced by
// renderAiMarkup. Loaded lazily from CDN; a MutationObserver picks up math
// inserted at any time so no call-site needs to opt in. If KaTeX fails to
// load, the raw LaTeX stays visible (same as before).

const KATEX_VERSION = "0.16.11";
const KATEX_CSS = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.css`;
const KATEX_JS = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist/katex.min.js`;
const MATH_SELECTOR = ".ws-ai-math,.ws-ai-math-block";

let katexPromise = null;
let observer = null;

function loadOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (window.katex) return resolve();
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error(`KaTeX load failed: ${src}`)), { once: true });
      return;
    }
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`KaTeX load failed: ${src}`));
    document.head.appendChild(s);
  });
}

function ensureKatex() {
  if (!katexPromise) {
    katexPromise = (async () => {
      if (!document.querySelector(`link[href="${KATEX_CSS}"]`)) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = KATEX_CSS;
        document.head.appendChild(link);
      }
      await loadOnce(KATEX_JS);
      return window.katex || null;
    })().catch((e) => {
      logWarn("notes.katex.unavailable", { error: String(e?.message || e) });
      return null;
    });
  }
  return katexPromise;
}

function renderMathIn(root) {
  const katex = window.katex;
  if (!katex) return;
  const scope = root?.nodeType === 1 ? root : document;
  const els = scope.matches?.(MATH_SELECTOR)
    ? [scope, ...(scope.querySelectorAll ? scope.querySelectorAll(MATH_SELECTOR) : [])]
    : (scope.querySelectorAll ? scope.querySelectorAll(MATH_SELECTOR) : []);
  for (const el of els) {
    if (el.dataset.katexDone) continue;
    el.dataset.katexDone = "1";
    const tex = (el.textContent || "").trim();
    if (!tex) continue;
    try {
      katex.render(tex, el, {
        throwOnError: false,
        displayMode: el.classList.contains("ws-ai-math-block"),
        output: "html",
      });
      el.classList.add("katex-rendered");
    } catch { /* keep raw latex */ }
  }
}

export function initAiMath() {
  ensureKatex().then((katex) => {
    if (!katex) return;
    renderMathIn(document);
    if (observer) return;
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches?.(MATH_SELECTOR) || node.querySelector?.(MATH_SELECTOR)) {
            renderMathIn(node);
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
}
