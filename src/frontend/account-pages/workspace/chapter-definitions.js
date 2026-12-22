// Chapter lexicon — definitions, key concepts/vocabulary and translations,
// stored as JSON on chapters.definitions / chapters.key_concepts /
// chapters.translations. Rendered in a tabbed panel; empty sections are
// hidden entirely (no useless buttons for empty D1 columns).

import { renderAiMarkup } from "./ai-markup.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

let api = null;
export function setDefinitionsApi(apis) { api = apis; }

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function parseField(v) {
  if (v == null || v === "") return null;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return null; }
}

const asList = (v, key) => {
  const p = parseField(v);
  const list = Array.isArray(p) ? p : Array.isArray(p?.[key]) ? p[key] : [];
  return list.filter((d) => d && String(d.term || "").trim());
};

/** Full lexicon of a chapter: {definitions, notions, vocabulary, translations, language, total}. */
export function chapterLexicon(chapter) {
  const definitions = asList(chapter?.definitions, "definitions").map((d) => ({
    ...d,
    kind: d.kind || "definition",
  }));
  const kc = parseField(chapter?.key_concepts) || {};
  const notions = asList(kc, "notions");
  const vocabulary = asList(kc, "vocabulary");
  const tr = parseField(chapter?.translations);
  const translations = asList(tr, "items").map((t) => ({ term: t.term, translation: t.translation }));
  const language = tr?.language ? String(tr.language) : "";
  return {
    definitions, notions, vocabulary, translations, language,
    total: definitions.length + notions.length + vocabulary.length + translations.length,
  };
}

/** Definitions only — kept for callers that just need that list. */
export function chapterDefinitions(chapter) {
  return chapterLexicon(chapter).definitions;
}

const KIND_LABEL = { definition: "Définition", vocabulaire: "Vocabulaire", notion: "Notion", formule: "Formule" };

function definitionItemHTML(d) {
  const kind = KIND_LABEL[d.kind] || "Définition";
  const hay = `${d.term} ${d.definition || ""} ${d.example || ""}`.toLowerCase();
  return `
    <details class="cd-item" data-term="${esc(hay)}">
      <summary>
        <span class="cd-kind cd-kind-${esc(d.kind || "definition")}">${esc(kind)}</span>
        <strong class="cd-term">${renderAiMarkup(String(d.term))}</strong>
      </summary>
      <div class="cd-def">${renderAiMarkup(String(d.definition || ""))}</div>
      ${d.example ? `<div class="cd-example"><span class="cd-example-label">Exemple</span>${renderAiMarkup(String(d.example))}</div>` : ""}
    </details>`;
}

function notionItemHTML(n) {
  const hay = `${n.term} ${n.note || ""}`.toLowerCase();
  return `
    <div class="cd-item cd-item-static" data-term="${esc(hay)}">
      <div class="cd-static-head">
        <span class="cd-kind cd-kind-notion">Notion</span>
        <strong class="cd-term">${renderAiMarkup(String(n.term))}</strong>
      </div>
      ${n.note ? `<div class="cd-def">${renderAiMarkup(String(n.note))}</div>` : ""}
    </div>`;
}

function vocabItemHTML(v) {
  const hay = `${v.term} ${v.definition || ""}`.toLowerCase();
  return `
    <div class="cd-item cd-item-static" data-term="${esc(hay)}">
      <div class="cd-static-head">
        <span class="cd-kind cd-kind-vocabulaire">Vocabulaire</span>
        <strong class="cd-term">${renderAiMarkup(String(v.term))}</strong>
      </div>
      ${v.definition ? `<div class="cd-def">${renderAiMarkup(String(v.definition))}</div>` : ""}
    </div>`;
}

function translationItemHTML(t) {
  const hay = `${t.term} ${t.translation || ""}`.toLowerCase();
  return `
    <div class="cd-item cd-item-static" data-term="${esc(hay)}">
      <div class="cd-static-head">
        <span class="cd-kind cd-kind-formule">Traduction</span>
        <strong class="cd-term">${renderAiMarkup(String(t.term))}</strong>
        <span class="cd-arrow" aria-hidden="true">→</span>
        <strong class="cd-term cd-term-target">${renderAiMarkup(String(t.translation))}</strong>
      </div>
    </div>`;
}

function tabContentHTML(tab, lex) {
  if (tab === "definitions") return lex.definitions.map(definitionItemHTML).join("");
  if (tab === "notions") {
    return [
      lex.notions.length ? `<div class="cd-section-title">Notions importantes</div>${lex.notions.map(notionItemHTML).join("")}` : "",
      lex.vocabulary.length ? `<div class="cd-section-title">Vocabulaire</div>${lex.vocabulary.map(vocabItemHTML).join("")}` : "",
    ].join("");
  }
  return lex.translations.map(translationItemHTML).join("");
}

function openLexiconModal(chapter) {
  const lex = chapterLexicon(chapter);
  const tabs = [
    { key: "definitions", label: "Définitions", count: lex.definitions.length },
    { key: "notions", label: "Notions & vocab", count: lex.notions.length + lex.vocabulary.length },
    { key: "translations", label: `Traductions${lex.language ? ` · ${lex.language}` : ""}`, count: lex.translations.length },
  ].filter((t) => t.count > 0);
  const active = tabs[0]?.key || "definitions";
  const title = `Lexique — ${chapter.lesson_name || "chapitre"}`;
  const total = lex.total;

  const root = document.getElementById("modalRoot");
  root.hidden = false;
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ws-modal-full cd-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="ws-modal-head">
          <div><h2>${esc(title)}</h2><p class="cd-count">${total} élément${total > 1 ? "s" : ""}</p></div>
          <div class="cd-head-actions">
            <button class="ws-btn ws-btn-ghost" type="button" data-regen>Régénérer</button>
            <button class="ws-icon-btn" type="button" data-close aria-label="Fermer">${uiIcon("x", 13)}</button>
          </div>
        </div>
        <div class="ws-modal-body cd-body">
          ${tabs.length ? `
            <div class="cd-tabs" role="tablist">
              ${tabs.map((t) => `<button class="cd-tab ${t.key === active ? "active" : ""}" type="button" role="tab" data-tab="${t.key}">${esc(t.label)} <span class="cd-tab-count">${t.count}</span></button>`).join("")}
            </div>
            <input class="cd-search" type="search" placeholder="Filtrer…" data-search>
            <div class="cd-list" data-list>${tabContentHTML(active, lex)}</div>
          ` : `<div class="cd-empty"><p>Aucun lexique pour ce chapitre.</p><p class="cd-hint">Les définitions, notions et traductions sont extraites du cours par l'IA.</p></div>`}
        </div>
      </div>
    </div>`;
  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });

  const list = root.querySelector("[data-list]");
  const search = root.querySelector("[data-search]");
  const bindSearch = () => {
    search?.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      list?.querySelectorAll("[data-term]").forEach((el) => {
        el.hidden = q && !el.dataset.term.includes(q);
      });
    });
  };
  bindSearch();

  root.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      root.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      if (list) list.innerHTML = tabContentHTML(btn.dataset.tab, lex);
      if (search) { search.value = ""; bindSearch(); }
    });
  });

  root.querySelector("[data-regen]")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "Génération…";
    try {
      await api?.apiLearning?.("chapter-definitions", { lesson_id: chapter.lesson_id });
      api?.toast?.("Lexique régénéré");
      await api?.reload?.();
      close();
      const fresh = api?.getChapter?.(chapter.lesson_id) || chapter;
      openChapterDefinitions(fresh);
    } catch (err) {
      api?.toast?.(err.message || "Erreur");
      btn.disabled = false;
      btn.textContent = "Régénérer";
    }
  });
  return { close };
}

/**
 * Opens the lexicon panel. Returns false when the chapter has no course body
 * at all (nothing to extract from) — callers use this to hide the button.
 */
export function openChapterDefinitions(chapter) {
  const lex = chapterLexicon(chapter);
  if (!lex.total && !chapter?.body?.trim()) {
    api?.toast?.("Génère d'abord le cours — le lexique en est extrait.");
    return false;
  }
  openLexiconModal(chapter);
  return true;
}

/** True when the chapter has any lexicon content — drives button visibility. */
export function hasLexicon(chapter) {
  return chapterLexicon(chapter).total > 0;
}
