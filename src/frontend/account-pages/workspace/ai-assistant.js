// Section assistant — one collapsible Q/R panel for the four workspace
// sections (tasks / subjects / notes / timetable). No chat history is kept or
// shown: each exchange is a standalone question → answer pair rendered with
// the course markup renderer. The backend picks the right D1 per scope.

import { renderAiMarkup } from "./ai-markup.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

let deps = null;

const SCOPE_LABELS = {
  tasks: "Tâches",
  subjects: "Matières",
  notes: "Notes",
  timetable: "Emploi du temps",
};

function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function bubble(kind, html) {
  return `<div class="ws-ai-msg ws-ai-msg-${kind}">${html}</div>`;
}

export function initAssistant({ apiLearning, getScope }) {
  deps = { apiLearning, getScope };
  const btn = document.getElementById("aiAssistantBtn");
  if (!btn) return;

  const panel = el(`
    <aside class="ws-ai-panel" id="aiPanel" hidden aria-label="Assistant IA">
      <header class="ws-ai-head">
        <div class="ws-ai-title"><span class="ws-ai-dot"></span><h2>Assistant</h2><span class="ws-ai-scope" id="aiScopeLabel"></span></div>
        <button class="ws-icon-btn" type="button" id="aiPanelClose" title="Replier">${uiIcon("x", 13)}</button>
      </header>
      <div class="ws-ai-log" id="aiLog">
        <div class="ws-ai-empty" id="aiEmpty">
          <p>Pose une question sur <b id="aiEmptyScope">cette section</b> — la réponse s'appuie sur les données de la section.</p>
        </div>
      </div>
      <form class="ws-ai-form" id="aiForm">
        <input type="text" id="aiInput" placeholder="Ta question…" autocomplete="off" maxlength="2000">
        <button class="ws-btn ws-btn-primary" type="submit" id="aiSend" title="Envoyer">${uiIcon("send", 14)}</button>
      </form>
    </aside>`);
  document.querySelector(".ws-app").appendChild(panel);

  const log = panel.querySelector("#aiLog");
  const empty = panel.querySelector("#aiEmpty");
  const scopeLabel = panel.querySelector("#aiScopeLabel");
  const emptyScope = panel.querySelector("#aiEmptyScope");
  const input = panel.querySelector("#aiInput");
  const send = panel.querySelector("#aiSend");
  let busy = false;

  const currentScope = () => deps?.getScope?.() || { scope: "tasks", label: "Tâches" };

  function refreshScopeLabel() {
    const s = currentScope();
    scopeLabel.textContent = SCOPE_LABELS[s.scope] || s.label || "";
    emptyScope.textContent = `la section ${SCOPE_LABELS[s.scope] || "courante"}`;
  }

  function scrollBottom() { log.scrollTop = log.scrollHeight; }

  function setOpen(open) {
    panel.hidden = !open;
    btn.classList.toggle("is-open", open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) { refreshScopeLabel(); input.focus(); }
  }

  btn.addEventListener("click", () => setOpen(panel.hidden));
  panel.querySelector("#aiPanelClose").addEventListener("click", () => setOpen(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) setOpen(false);
  });

  panel.querySelector("#aiForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const question = input.value.trim();
    if (!question || busy) return;
    const scopeInfo = currentScope();
    busy = true;
    send.disabled = true;
    input.value = "";
    empty?.remove();
    log.insertAdjacentHTML("beforeend", bubble("user", `<div class="ws-ai-q">${escapeHtml(question)}</div>`));
    const pending = el(`<div class="ws-ai-msg ws-ai-msg-ai"><div class="ws-ai-a ws-ai-loading"><span></span><span></span><span></span></div></div>`);
    log.appendChild(pending);
    scrollBottom();
    try {
      const payload = { scope: scopeInfo.scope, question };
      if (scopeInfo.subjectId) payload.subject_id = scopeInfo.subjectId;
      if (scopeInfo.lessonId) payload.lesson_id = scopeInfo.lessonId;
      const res = await deps.apiLearning("assistant", payload);
      const answer = String(res?.answer || "").trim() || "(réponse vide)";
      pending.innerHTML = `<div class="ws-ai-a">${renderAiMarkup(answer)}</div>`;
    } catch (err) {
      pending.innerHTML = `<div class="ws-ai-a ws-ai-error">${escapeHtml(err?.message || "Erreur")}</div>`;
    } finally {
      busy = false;
      send.disabled = false;
      scrollBottom();
      input.focus();
    }
  });

  // Keep the scope label in sync when the user switches sections.
  const observer = new MutationObserver(refreshScopeLabel);
  observer.observe(document.getElementById("pageTitle"), { childList: true, characterData: true, subtree: true });
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
