// Chapter translations — stored lexicon (chapters.translations) + an
// on-device translation tool powered by the browser's built-in Translator
// API (Chrome "Google Traduction" intégrée), targeting the subject language.

import { renderAiMarkup } from "./ai-markup.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const LANG_MAP = {
  anglais: "en", english: "en",
  espagnol: "es", spanish: "es",
  allemand: "de", german: "de", deutsche: "de",
  italien: "it", italian: "it",
  portugais: "pt", portuguese: "pt",
  néerlandais: "nl", dutch: "nl", neerlandais: "nl",
  russe: "ru", russian: "ru",
  arabe: "ar", arabic: "ar",
  chinois: "zh", chinese: "zh", mandarin: "zh",
  japonais: "ja", japanese: "ja",
  coréen: "ko", korean: "ko", coreen: "ko",
  latin: "la", latin: "la",
  suédois: "sv", swedish: "sv", suedois: "sv",
  norvégien: "no", norwegian: "no", norvegien: "no",
  danois: "da", danish: "da",
  finnois: "fi", finnish: "fi",
  polonais: "pl", polish: "pl",
  turc: "tr", turkish: "tr",
  grec: "el", greek: "el",
  hébreu: "he", hebrew: "he", hebreu: "he",
  hindi: "hi", urdu: "ur",
};

export function subjectLanguageCode(subject) {
  const raw = String(subject?.foreign_language || "").trim();
  if (!raw) return "";
  const lower = raw.toLowerCase();
  if (/^[a-z]{2}(-[a-z]{2,4})?$/i.test(raw)) return raw.toLowerCase();
  return LANG_MAP[lower] || "";
}

function TranslatorAPI() {
  return globalThis.Translator || null;
}

export function chapterTranslationsData(chapter) {
  try {
    const p = typeof chapter?.translations === "string" ? JSON.parse(chapter.translations) : chapter?.translations;
    if (p && typeof p === "object") {
      const items = Array.isArray(p.items) ? p.items.filter((i) => i && (i.term || i.translation)) : [];
      return { language: p.language || "", items };
    }
  } catch { /* ignore */ }
  return { language: "", items: [] };
}

export function openChapterTranslations(chapter, { subject = null, toast = () => {} } = {}) {
  const root = document.querySelector("#modalRoot");
  if (!root) return;
  const data = chapterTranslationsData(chapter);
  const langCode = subjectLanguageCode(subject);
  const langLabel = subject?.foreign_language || data.language || "langue de la matière";
  const itemsHTML = data.items.length
    ? data.items.map((it) => `
      <div class="ws-tr-item">
        <span class="ws-tr-term">${renderAiMarkup(String(it.term ?? ""))}</span>
        <span class="ws-tr-arrow">→</span>
        <span class="ws-tr-value">${renderAiMarkup(String(it.translation ?? it.traduction ?? ""))}</span>
      </div>`).join("")
    : `<p class="ws-tr-empty">Aucun terme traduit pour ce chapitre — la liste se remplit quand le cours est généré ou le lexique extrait.</p>`;

  const hasTranslator = !!TranslatorAPI();
  root.hidden = false;
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <section class="ws-modal ws-modal-full ws-tr-modal" role="dialog" aria-modal="true" aria-label="Traductions — ${esc(chapter.lesson_name || "Chapitre")}">
        <header class="ws-modal-head">
          <div>
            <h2>Traductions</h2>
            <p>${esc(chapter.lesson_name || "Chapitre")}${subject?.subject_name ? ` · ${esc(subject.subject_name)}` : ""} — ${esc(langLabel)}</p>
          </div>
          <button class="ws-icon-btn" type="button" data-close aria-label="Fermer">${uiIcon("x", 13)}</button>
        </header>
        <div class="ws-modal-body ws-tr-body">
          <section class="ws-tr-list">
            <h3>Lexique du chapitre <span class="ws-tr-count">${data.items.length}</span></h3>
            <div class="ws-tr-items">${itemsHTML}</div>
          </section>
          <section class="ws-tr-tool">
            <h3>Outil de traduction</h3>
            ${hasTranslator && langCode ? `
            <div class="ws-tr-tool-box">
              <div class="ws-tr-dirs">
                <button type="button" class="ws-tr-dir is-on" data-dir="fr-to-lang">FR → ${esc(langLabel)}</button>
                <button type="button" class="ws-tr-dir" data-dir="lang-to-fr">${esc(langLabel)} → FR</button>
              </div>
              <textarea class="ws-tr-input" rows="4" placeholder="Texte à traduire…"></textarea>
              <button type="button" class="ws-btn ws-btn-primary ws-tr-go">Traduire</button>
              <div class="ws-tr-output" hidden></div>
            </div>
            <p class="ws-tr-hint">Traduction par l'API intégrée du navigateur (Chrome) — fonctionne hors ligne après le premier téléchargement des modèles.</p>`
            : `<p class="ws-tr-empty">${hasTranslator
              ? "Renseigne la langue de la matière dans les réglages de la matière pour activer l'outil."
              : "L'outil de traduction nécessite le navigateur Chrome (API Translator intégrée). La liste des traductions reste accessible."}</p>`}
          </section>
        </div>
        <footer class="ws-modal-foot">
          <span>Traductions du chapitre</span>
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>
        </footer>
      </section>
    </div>`;

  const close = () => { root.hidden = true; root.innerHTML = ""; };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => {
    if (e.target.classList.contains("ws-modal-backdrop")) close();
  });

  const toolBox = root.querySelector(".ws-tr-tool-box");
  if (!toolBox) return;
  const input = toolBox.querySelector(".ws-tr-input");
  const output = toolBox.querySelector(".ws-tr-output");
  const goBtn = toolBox.querySelector(".ws-tr-go");
  const dirBtns = toolBox.querySelectorAll(".ws-tr-dir");
  let direction = "fr-to-lang";
  let translator = null;
  let translatorKey = "";

  dirBtns.forEach((b) => b.addEventListener("click", () => {
    dirBtns.forEach((x) => x.classList.toggle("is-on", x === b));
    direction = b.dataset.dir;
    translator = null;
    translatorKey = "";
    output.hidden = true;
  }));

  goBtn.addEventListener("click", async () => {
    const text = input.value.trim();
    if (!text) return;
    const source = direction === "fr-to-lang" ? "fr" : langCode;
    const target = direction === "fr-to-lang" ? langCode : "fr";
    goBtn.disabled = true;
    goBtn.textContent = "Traduction…";
    output.hidden = false;
    output.textContent = "Chargement du modèle de traduction…";
    try {
      const key = `${source}>${target}`;
      if (!translator || translatorKey !== key) {
        const T = TranslatorAPI();
        const availability = await T.availability({ sourceLanguage: source, targetLanguage: target }).catch(() => "unavailable");
        if (availability === "unavailable") throw new Error("Langue non supportée par le navigateur");
        translator = await T.create({ sourceLanguage: source, targetLanguage: target, monitor(ev) {
          if (ev && typeof ev.loaded === "number" && ev.loaded < 1) {
            output.textContent = `Téléchargement du modèle… ${Math.round(ev.loaded * 100)} %`;
          }
        }});
        translatorKey = key;
      }
      const result = await translator.translate(text);
      output.innerHTML = renderAiMarkup(String(result ?? ""));
    } catch (err) {
      output.textContent = `Traduction impossible : ${err?.message || "API indisponible"} — elle nécessite Chrome et le téléchargement du modèle de langue.`;
    } finally {
      goBtn.disabled = false;
      goBtn.textContent = "Traduire";
    }
  });
}
