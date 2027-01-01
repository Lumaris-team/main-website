// Chapter tools — creation type chooser, review methods, spaced repetition,
// flashcard reviewer, AI Q&A and evaluation flag.
// Wired from script.js via setChapterApi().

import { lumarisDateField, refreshDatePickerLabels } from "./date-picker.js";
import { copyAiText, renderAiMarkup } from "./ai-markup.js";
import { showQuota } from "/lib/ai-models.js";
import { authedFetch } from "/lib/auth.js";
import { mountActivityComponent } from "./activity-runner.js";
import { lumarisPrompt } from "/lib/dialog.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

let api = null;
export function setChapterApi(apis) { api = apis; }

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Réponse structurée → HTML lisible. Jamais de JSON brut : on formate les
// formes connues (Vrai/Faux, texte, trous, listes), repli sur clé: valeur.
function answerToHtml(answer) {
  if (answer == null || answer === "") return `<p class="ct-note">Pas de corrigé fourni.</p>`;
  if (typeof answer !== "object") return renderAiMarkup(String(answer));
  if ("value" in answer && typeof answer.value === "boolean") {
    const just = typeof answer.justification === "string" ? answer.justification.trim() : "";
    return renderAiMarkup(`**${answer.value ? "Vrai" : "Faux"}.**${just ? ` ${just}` : ""}`);
  }
  const txt = answer.text ?? answer.answer ?? answer.solution ?? answer.correct;
  if (typeof txt === "string" && txt.trim()) return renderAiMarkup(txt);
  if (Array.isArray(answer.blanks) && answer.blanks.length)
    return renderAiMarkup(answer.blanks.map((b) => `- ${typeof b === "string" ? b : JSON.stringify(b)}`).join("\n"));
  if (Array.isArray(answer.items) && answer.items.length)
    return renderAiMarkup(answer.items.map((b, i) => `${i + 1}. ${typeof b === "string" ? b : (b?.text ?? b?.label ?? JSON.stringify(b))}`).join("\n"));
  const entries = Object.entries(answer).filter(([, v]) => v != null && v !== "" && typeof v !== "object");
  if (entries.length)
    return renderAiMarkup(entries.map(([k, v]) => `- **${k}** : ${v}`).join("\n"));
  return `<pre class="ct-answer-json">${esc(JSON.stringify(answer, null, 2))}</pre>`;
}

// ---------- modal helper ----------
function openModal({ title, body, foot = "", wide = false, onMount } = {}) {
  const root = document.getElementById("modalRoot");
  // Keep the previous dialog mounted when a secondary workflow is opened
  // (for example the error journal from global synthesis). Restoring the DOM
  // node also preserves its listeners and current form state.
  const previous = root.hidden ? null : root.firstElementChild;
  previous?.remove();
  root.hidden = false;
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ${wide ? "ws-modal-form" : "ws-gen-modal"}" role="dialog" aria-modal="true">
        <div class="ws-modal-head"><h2>${esc(title)}</h2><button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button></div>
        <div class="ws-modal-body">${body}</div>
        ${foot ? `<div class="ws-modal-foot">${foot}</div>` : ""}
      </div>
    </div>`;
  const close = () => {
    root.replaceChildren();
    if (previous) {
      root.append(previous);
      root.hidden = false;
    } else {
      root.hidden = true;
    }
  };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });
  const modal = { close, el: root.querySelector(".ws-modal") };
  onMount?.(modal);
  return modal;
}

// ---------- duration estimate ----------
function chapterSourceLen(ch) {
  return String(ch?.body || "").length + String(ch?.raw_lessons || "").length + String(ch?.raw_recorded_lessons || "").length;
}
// Rough indicative durations (minutes); actual time varies with the content and available provider.
export function estimateMinutes(ch, kind = "course") {
  const chars = chapterSourceLen(ch);
  const base = { course: 15000, flashcards: 22000, activities: 18000, ask: 0 }[kind] || 15000;
  if (!base) return 0;
  return Math.max(1, Math.min(15, Math.round(chars / base) + (kind === "course" ? 2 : 1)));
}

export function confirmGenerate({ title, minutes, detail = "", confirmLabel = "Générer", extra = "", onGo }) {
  openModal({
    title,
    body: `
      <div class="ct-estimate">
        <div class="ct-estimate-icon">≈</div>
        <div>
          <p class="ct-estimate-line"><strong>~${minutes} min</strong> de durée indicative</p>
          <p class="ct-estimate-sub">La génération avance par étapes et sa progression est sauvegardée ; vous pouvez revenir plus tard.${detail ? ` ${esc(detail)}` : ""}</p>
        </div>
      </div>${extra}`,
    foot: `
      <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
      <button class="ws-btn ws-btn-primary" type="button" data-go>${esc(confirmLabel)}</button>`,
    onMount(m) {
      m.el.querySelector("[data-go]").addEventListener("click", () => { m.close(); onGo?.(m.el); });
    },
  });
}

// ---------- creation type chooser ----------
export function openCreateChooser({ onPick }) {
  const choices = [
    { key: "task", label: "Tâche", desc: "Une chose à faire, avec planification et métadonnées" },
    { key: "event", label: "Événement", desc: "Un événement ponctuel ou daté" },
    { key: "chapter", label: "Chapitre", desc: "Un chapitre de cours avec outils IA" },
    { key: "evaluation", label: "Évaluation", desc: "Un contrôle ou examen daté — notation /x, durée max et plan de révision" },
  ];
  openModal({
    title: "Créer quelque chose",
    wide: true,
    body: `<div class="ct-choice-grid">${choices.map((c) => `
      <button class="ct-choice" type="button" data-pick="${c.key}">
        <span class="ct-choice-label">${c.label}</span>
        <span class="ct-choice-desc">${c.desc}</span>
      </button>`).join("")}</div>`,
    onMount(m) {
      m.el.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", () => {
        const key = b.dataset.pick;
        m.close();
        onPick?.(key);
      }));
    },
  });
}

// ---------- chapter helpers ----------
function parseJSONField(v, fallback = null) {
  if (!v) return fallback;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return fallback; }
}

async function updateChapter(lessonId, fields) {
  await api.apiSubjects("update-chapter", { lesson_id: lessonId, fields });
  await api.reload?.();
}

// ---------- resumable chapter learning ----------
function learningSessionSummary(session) {
  const mins = Math.max(0, Math.round((Number(session.duration_seconds) || 0) / 60));
  const score = session.score == null ? "—" : `${Math.round(Number(session.score))}%`;
  return `${score} · ${Number(session.points) || 0} pts · ${mins} min`;
}

function renderLearningDashboard(modal, chapter, data) {
  const body = modal.el.querySelector(".ws-modal-body");
  const active = Array.isArray(data.sessions) ? data.sessions : [];
  const history = Array.isArray(data.history) ? data.history : [];
  body.innerHTML = `
    <div class="ct-learning-dashboard">
      <div class="ct-learning-score"><strong>${Number(data.points_total) || 0}</strong><span>points · ${Number(data.session_count) || 0} séances enregistrées</span></div>
      <div class="ct-learning-launch">
        <button class="ws-btn ws-btn-primary" type="button" data-start="exercise">Lancer des exercices</button>
        <button class="ws-btn ws-btn-ghost" type="button" data-start="review">Réviser les flashcards</button>
      </div>
      ${active.length ? `<h3>À reprendre</h3><div class="ct-learning-list">${active.map((s) => `
        <article class="ct-learning-item">
          <div><strong>${esc(s.activity_type === "exercise" ? "Exercices" : s.activity_type === "review" ? "Révision" : s.activity_type === "test" ? "Examen blanc" : "Apprentissage guidé")}</strong>
          <span>${esc(s.method || "")} · ${esc(s.status === "awaiting_save" ? "bilan à enregistrer" : "en cours")}</span></div>
          <div class="ct-learning-actions"><button class="ws-btn ws-btn-ghost" type="button" data-resume="${esc(s.id)}">${s.status === "awaiting_save" ? "Voir le bilan" : "Reprendre"}</button>
          <button class="ws-icon-btn" type="button" data-discard="${esc(s.id)}" aria-label="Supprimer la session">${uiIcon("x", 13)}</button></div>
        </article>`).join("")}</div>` : ""}
      <h3>Historique</h3>
      ${history.length ? `<div class="ct-learning-list">${history.slice(0, 20).map((s) => `
        <article class="ct-learning-item">
          <div><strong>${esc(s.activity_type === "exercise" ? "Exercices" : s.activity_type === "review" ? "Révision" : s.activity_type === "test" ? "Examen blanc" : "Apprentissage guidé")}</strong>
          <span>${esc(s.saved_at || s.completed_at || s.created_at || "")}</span></div>
          <div class="ct-learning-meta">${esc(learningSessionSummary(s))}</div>
          ${s.summary ? renderAiMarkup(s.summary) : ""}
        </article>`).join("")}</div>` : `<p class="ct-note">Aucune séance enregistrée pour ce chapitre.</p>`}
    </div>`;
  body.querySelectorAll("[data-start]").forEach((button) => button.addEventListener("click", () => {
    modal.close();
    openLearningSession(chapter, button.dataset.start);
  }));
  body.querySelectorAll("[data-resume]").forEach((button) => button.addEventListener("click", () => {
    modal.close();
    api.apiLearning("session-resume", { session_id: button.dataset.resume })
      .then((session) => session.activity_type === "guided"
        ? openLearnSession(chapter, session.method, session)
        : session.activity_type === "test"
          ? openTestSimulation(chapter, session)
          : showLearningSession(chapter, session))
      .catch((error) => api.toast?.(error.message));
  }));
  body.querySelectorAll("[data-discard]").forEach((button) => button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await api.apiLearning("session-discard", { session_id: button.dataset.discard });
      renderLearningDashboard(modal, chapter, await api.apiLearning("sessions", { lesson_id: chapter.lesson_id }));
    } catch (error) {
      api.toast?.(error.message);
      button.disabled = false;
    }
  }));
}

export function openLearningDashboard(chapter) {
  return openModal({
    title: `Apprentissage — ${chapter.lesson_name || "chapitre"}`,
    wide: true,
    body: `<div class="ct-gen-loading"><div class="ct-gen-spinner"></div><p>Chargement de la progression…</p></div>`,
    onMount(modal) {
      api.apiLearning("sessions", { lesson_id: chapter.lesson_id })
        .then((data) => renderLearningDashboard(modal, chapter, data))
        .catch((error) => {
          modal.el.querySelector(".ws-modal-body").innerHTML = `<p class="ct-note">Erreur : ${esc(error.message)}</p>`;
        });
    },
  });
}

export function openLearningSession(chapter, activityType, opts = {}) {
  const taskExtra = opts.task_id ? { task_id: opts.task_id } : {};
  const methodExtra = opts.method ? { method: opts.method } : {};
  const sessionTitle = opts.title || (activityType === "review" ? "Révision" : activityType === "guided" ? "Apprentissage" : "Exercices");
  const openSessionModal = (extra = {}) => openModal({
    title: `${sessionTitle} — ${chapter.lesson_name || "chapitre"}`,
    wide: true,
    body: `<div class="ct-gen-loading"><div class="ct-gen-spinner"></div><p>${activityType === "review" ? "Préparation des flashcards dues…" : "Génération des questions à partir du cours…"}</p></div>`,
    foot: `<button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer et reprendre plus tard</button>`,
    onMount(modal) {
      (async () => {
        try {
          const result = await api.apiLearning("session-start", {
            lesson_id: chapter.lesson_id,
            activity_type: activityType,
            ...taskExtra,
            ...methodExtra,
            ...extra,
          });
          if (!modal.el.isConnected) return;
          if (result.requires_choice) {
            const session = result.session;
            const body = modal.el.querySelector(".ws-modal-body");
            body.innerHTML = `<p class="ct-note">Une séance ${session.status === "awaiting_save" ? "terminée sans décision" : "non terminée"} existe déjà. Voulez-vous la reprendre ou la supprimer avant d’en démarrer une nouvelle ?</p>`;
            modal.el.querySelector(".ws-modal-foot").innerHTML = `
              <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
              <button class="ws-btn ws-btn-ghost" type="button" data-discard>Supprimer et recommencer</button>
              <button class="ws-btn ws-btn-primary" type="button" data-resume>Reprendre</button>`;
            modal.el.querySelector("[data-close]").addEventListener("click", modal.close);
            modal.el.querySelector("[data-discard]").addEventListener("click", async () => {
              try {
                await api.apiLearning("session-discard", { session_id: session.id });
                modal.close();
                openLearningSession(chapter, activityType);
              } catch (error) {
                body.innerHTML = `<p class="ct-note">Erreur : ${esc(error.message)}</p>`;
              }
            });
            modal.el.querySelector("[data-resume]").addEventListener("click", () => {
              modal.close();
              showLearningSession(chapter, session);
            });
            return;
          }
          if (!modal.el.isConnected) return;
          showLearningSession(chapter, result.session, modal);
        } catch (error) {
          if (modal.el.isConnected) {
            modal.el.querySelector(".ws-modal-body").innerHTML = `<p class="ct-note">Erreur : ${esc(error.message)}</p>`;
          }
        }
      })();
    },
  });

  if (activityType !== "exercise") return openSessionModal(taskExtra);

  // Exercise sessions ask for count + time limit + difficulty up front.
  // Optional linked chapter: exercises apply this lesson (e.g. a global
  // method lesson) to that chapter — paragraph-writing tasks are generated.
  const focusOptions = (api.getChapters?.() || [])
    .filter((c) => Number(c.lesson_id) !== Number(chapter.lesson_id))
    .map((c) => ({ id: c.lesson_id, label: `${api.getSubjectName?.(c.subject_id) ? `${api.getSubjectName(c.subject_id)} · ` : ""}${c.lesson_name || `Chapitre ${c.lesson_id}`}` }));
  return openModal({
    title: `Exercices — ${chapter.lesson_name || "chapitre"}`,
    body: `
      <div class="ct-testcfg">
        <p class="ct-note">Les exercices sont générés par l'IA à partir du cours du chapitre. Choisissez le nombre de questions, la durée maximale et la difficulté.</p>
        <div class="ct-testcfg-grid">
          <label class="ws-field"><span class="ws-field-label">Nombre de questions</span>
            <input type="number" data-ex-count min="4" max="12" step="1" value="6"></label>
          <label class="ws-field"><span class="ws-field-label">Durée max (minutes, vide = aucune)</span>
            <input type="number" data-ex-duration min="1" max="600" placeholder="ex. 20"></label>
          <label class="ws-field"><span class="ws-field-label">Difficulté (/5)</span>
            <select data-ex-difficulty>${[1, 2, 3, 4, 5].map((d) => `<option value="${d}" ${d === 3 ? "selected" : ""}>${d}</option>`).join("")}</select></label>
          ${focusOptions.length ? `<label class="ws-field"><span class="ws-field-label">Chapitre lié (optionnel — ex. paragraphes sur un chapitre précis)</span>
            <select data-ex-focus><option value="">— aucun —</option>${focusOptions.map((o) => `<option value="${o.id}">${esc(o.label)}</option>`).join("")}</select></label>` : ""}
        </div>
        <label class="ws-field ws-field-check" style="margin-top:10px"><input type="checkbox" data-ex-keyboard checked>
          <span><strong>Questions à saisie clavier</strong> — décochez pour ne générer que des questions à correction instantanée (QCM, vrai/faux, texte à trous, association…) : réponses, indices et justifications sont pré-calculés, aucune latence à la correction.</span></label>
      </div>`,
    foot: `
      <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
      <button class="ws-btn ws-btn-primary" type="button" data-ex-start>Générer les exercices</button>`,
    onMount(m) {
      m.el.querySelector("[data-close]").addEventListener("click", m.close);
      m.el.querySelector("[data-ex-start]").addEventListener("click", (event) => {
        const count = Math.max(4, Math.min(12, Math.round(Number(m.el.querySelector("[data-ex-count]").value) || 6)));
        const durRaw = m.el.querySelector("[data-ex-duration]").value;
        const maxMinutes = durRaw ? Math.max(1, Math.min(600, Number(durRaw) || 60)) : null;
        const difficulty = Math.max(1, Math.min(5, Number(m.el.querySelector("[data-ex-difficulty]").value) || 3));
        const focusRaw = m.el.querySelector("[data-ex-focus]")?.value || "";
        const focusId = focusRaw ? Number(focusRaw) : 0;
        const keyboardInput = m.el.querySelector("[data-ex-keyboard]")?.checked !== false;
        const startButton = event.currentTarget;
        startButton.disabled = true;
        startButton.textContent = "Préparation…";
        m.close();
        openSessionModal({ count, max_minutes: maxMinutes, difficulty, keyboard_input: keyboardInput, ...(focusId ? { focus_lesson_id: focusId } : {}), ...taskExtra });
      });
    },
  });
}

function showLearningSession(chapter, initialSession, existingModal = null) {
  const modal = existingModal || openModal({
    title: `Séance — ${chapter.lesson_name || "chapitre"}`,
    wide: true,
    body: "",
    foot: `<button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer et reprendre plus tard</button>`,
  });
  modal.el.querySelector(".ws-modal-head h2").textContent = `Séance — ${chapter.lesson_name || "chapitre"}`;
  let session = initialSession;
  let feedback = null;
  let answeredQuestion = null;
  let revealed = false;
  let questionStartedAt = Date.now();
  let componentAnswer = null;
  let componentInstance = null;

  const finish = async () => {
    const body = modal.el.querySelector(".ws-modal-body");
    body.innerHTML = `<div class="ct-gen-loading"><div class="ct-gen-spinner"></div><p>Analyse de la séance et préparation du bilan…</p></div>`;
    modal.el.querySelector(".ws-modal-foot").innerHTML = "";
    try {
      session = await api.apiLearning("session-finish", { session_id: session.id });
      render();
    } catch (error) {
      body.innerHTML = `<p class="ct-note">Erreur : ${esc(error.message)}</p>
        <button class="ws-btn ws-btn-ghost" type="button" data-retry-finish>Réessayer</button>`;
      body.querySelector("[data-retry-finish]").addEventListener("click", finish);
    }
  };

  // Optional time limit (exercise sessions): countdown starts when the session
  // view opens and auto-finishes the session when it reaches zero.
  const maxMinutes = Number(session?.content?.options?.max_minutes) || 0;
  const deadline = maxMinutes ? Date.now() + maxMinutes * 60000 : 0;
  let timerId = null;
  const formatLeft = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

  const render = () => {
    const body = modal.el.querySelector(".ws-modal-body");
    const foot = modal.el.querySelector(".ws-modal-foot");
    const debrief = session.metrics?.debrief;
    if (session.status === "awaiting_save" || session.status === "saved") {
      body.innerHTML = `
        <div class="ct-learning-debrief">
          <div class="ct-learning-score"><strong>${Number(session.points) || 0}</strong><span>points · ${session.score == null ? "—" : `${Math.round(session.score)}%`} · ${Math.round((Number(session.duration_seconds) || 0) / 60)} min</span></div>
          ${renderAiMarkup(debrief?.summary || session.summary || "Bilan de séance indisponible.")}
          ${debrief?.strengths?.length ? `<h3>Points maîtrisés</h3><ul>${debrief.strengths.map((x) => `<li>${renderAiMarkup(x)}</li>`).join("")}</ul>` : ""}
          ${debrief?.weaknesses?.length ? `<h3>À revoir</h3><ul>${debrief.weaknesses.map((x) => `<li>${renderAiMarkup(x)}</li>`).join("")}</ul>` : ""}
          ${debrief?.next_step ? `<div><strong>Prochaine étape :</strong>${renderAiMarkup(debrief.next_step)}</div>` : ""}
          <p class="ct-note">Choisissez si cette séance doit rester dans l’historique.</p>
        </div>`;
      foot.innerHTML = session.status === "saved"
        ? `<button class="ws-btn ws-btn-primary" type="button" data-close>Fermer</button>`
        : `<button class="ws-btn ws-btn-ghost" type="button" data-discard>Supprimer la séance</button><button class="ws-btn ws-btn-primary" type="button" data-save>Enregistrer dans l’historique</button>`;
      foot.querySelector("[data-close]")?.addEventListener("click", modal.close);
      foot.querySelector("[data-save]")?.addEventListener("click", async (event) => {
        const saveButton = event.currentTarget;
        saveButton.disabled = true;
        try {
          session = await api.apiLearning("session-save", { session_id: session.id });
          if (session.linked_task?.checked) api.toast?.(`Tâche « ${session.linked_task.title || "liée"} » cochée`);
          await api.reload?.();
          render();
          const guidedTranscript = (session.progress?.history || [])
            .map((h) => `${h.role === "user" ? "Student" : "Tutor"}: ${h.content}`)
            .join("\n");
          if (session.activity_type === "guided" && guidedTranscript.trim()) {
            try {
              const debrief = await api.apiLearning("learn-debrief", {
                lesson_id: chapter.lesson_id, method: session.method, transcript: guidedTranscript,
              });
              modal.close();
              showDebrief(chapter, session.method, debrief);
            } catch (error) {
              api.toast?.(`Séance enregistrée, bilan de maîtrise indisponible : ${error.message}`);
            }
          }
        } catch (error) {
          api.toast?.(error.message);
          saveButton.disabled = false;
        }
      });
      foot.querySelector("[data-discard]")?.addEventListener("click", async (event) => {
        const discardButton = event.currentTarget;
        discardButton.disabled = true;
        try {
          await api.apiLearning("session-discard", { session_id: session.id });
          modal.close();
        } catch (error) {
          api.toast?.(error.message);
          discardButton.disabled = false;
        }
      });
      return;
    }

    const question = feedback ? answeredQuestion : session.current_question;
    if (!question) {
      body.innerHTML = `<p class="ct-note">Cette séance ne contient plus de question à traiter.</p>`;
      foot.innerHTML = `<button class="ws-btn ws-btn-primary" type="button" data-finish>Afficher le bilan</button>`;
      foot.querySelector("[data-finish]").addEventListener("click", finish);
      return;
    }
    questionStartedAt = Date.now();
    componentInstance?.destroy?.();
    componentInstance = null;
    componentAnswer = null;
    const qFormat = String(question.format || "");
    const qDetails = question.details && typeof question.details === "object" ? question.details : {};
    const isReview = session.activity_type === "review";
    const storedQuestions = Array.isArray(session.content?.questions) ? session.content.questions : [];
    const questionIndex = storedQuestions.findIndex((item) => String(item?.id || "") === String(question.id || ""));
    const questionNumber = questionIndex >= 0 ? questionIndex + 1 : 1;
    const adaptiveDifficulty = session.activity_type === "guided" && session.content?.options?.adaptive_difficulty === true;
    const interactive = !isReview && question.activity && question.activity.component;
    // activity.instruction duplique souvent question.question (titre + consigne
    // joints) — on n'affiche que le titre distinct + l'instruction, que le
    // composant masque lui-même s'il l'a intégrée (texte à trous, statement…).
    const act = interactive ? question.activity : null;
    const actInstr = String(act?.instruction || "").trim();
    const actTitle = String(act?.title || "").trim();
    const actTitleDistinct = !!actTitle && (!actInstr || (actTitle !== actInstr && !actInstr.startsWith(actTitle)));
    let questionHtml;
    if (interactive) {
      questionHtml = `${actTitleDistinct ? `<div class="ct-q-kicker">${esc(actTitle)}</div>` : ""}<div data-q-instr></div>`;
    } else if (qFormat === "BigText") {
      questionHtml = `<div class="ct-q-bigtext">${qDetails.kicker ? `<div class="ct-q-kicker">${esc(qDetails.kicker)}</div>` : ""}${renderAiMarkup(question.question)}</div>`;
    } else if (qFormat === "Image") {
      const imgSrc = typeof qDetails.image === "string" && /^https?:\/\//.test(qDetails.image) ? qDetails.image : null;
      questionHtml = `${imgSrc ? `<img class="ct-q-img" src="${esc(imgSrc)}" alt="">` : ""}
        <div class="ct-learning-question-text">${renderAiMarkup(question.question)}</div>
        ${qDetails.caption ? `<div class="ct-note">${esc(qDetails.caption)}</div>` : ""}`;
    } else {
      questionHtml = `<div class="ct-learning-question-text">${renderAiMarkup(question.question)}</div>`;
    }
    body.innerHTML = `
      <div class="ct-learning-question${qFormat && qFormat !== "RichText" ? ` ct-q-${esc(qFormat.toLowerCase())}` : ""}">
        <div class="ct-learning-progress">Question ${questionNumber} · ${session.question_count}${deadline ? ` · <span class="ct-session-timer" data-session-timer></span>` : ""}</div>
        ${adaptiveDifficulty ? `<div class="ct-note">Difficulté ajustée à partir de ta maîtrise et de tes dernières séances.</div>` : ""}
        ${question.learn ? `<div class="ct-note">${esc(question.learn)}</div>` : ""}
        ${questionHtml}
        ${isReview ? `
          ${revealed ? `<div class="ct-learning-answer">${answerToHtml(question.answer)}</div>` : `<button class="ws-btn ws-btn-ghost" type="button" data-reveal>Afficher la réponse</button>`}
          ${question.hint ? `<div class="ct-note">Indice : ${renderAiMarkup(question.hint)}</div>` : ""}` : interactive ? `
          <div data-component-host></div>` : `
          <textarea data-answer rows="4" placeholder="Écris ta réponse…"></textarea>`}
        ${feedback ? `<div class="ar-feedback ${feedback.correct ? "ok" : "ko"}">
          <div class="ar-fb-head">${feedback.correct ? `${uiIcon("check", 13)} Correct` : `${uiIcon("x", 13)} À retravailler`} · ${feedback.score}/100</div>
          <div class="ar-fb-comment">${renderAiMarkup(feedback.feedback || "")}</div>
          ${feedback.hint ? `<div class="ar-fb-hint">Indice : ${renderAiMarkup(feedback.hint)}</div>` : ""}
          ${question.explanation ? `<div class="ar-fb-expl">${renderAiMarkup(question.explanation)}</div>` : ""}
        </div>` : ""}
        <p class="ct-note">Chaque réponse est sauvegardée immédiatement et peut être reprise sur un autre appareil.</p>
      </div>`;
    const componentHost = body.querySelector("[data-component-host]");
    if (componentHost && interactive) {
      componentInstance = mountActivityComponent(question.activity);
      componentHost.appendChild(componentInstance.node);
      componentAnswer = componentInstance.getAnswer;
      const instrHost = body.querySelector("[data-q-instr]");
      if (instrHost) {
        instrHost.innerHTML = componentInstance.consumedInstruction
          ? ""
          : renderAiMarkup(actInstr || question.question);
      }
    }
    foot.innerHTML = feedback
      ? `<button class="ws-btn ws-btn-primary" type="button" data-next>${session.progress?.queue?.length ? "Continuer →" : "Voir le bilan"}</button>`
      : session.activity_type === "review"
        ? `<button class="ws-btn ws-btn-ghost" type="button" data-grade="2" ${revealed ? "" : "disabled"}>↓ Peu compris</button>
           <button class="ws-btn ws-btn-ghost" type="button" data-grade="4" ${revealed ? "" : "disabled"}>→ Compris</button>
           <button class="ws-btn ws-btn-primary" type="button" data-grade="5" ${revealed ? "" : "disabled"}>↑ Parfait</button>`
        : `<button class="ws-btn ws-btn-primary" type="button" data-answer>Valider la réponse</button>`;
    body.querySelector("[data-reveal]")?.addEventListener("click", () => { revealed = true; render(); });
    foot.querySelectorAll("[data-grade], [data-answer]").forEach((button) => button.addEventListener("click", async () => {
      const payload = {
        session_id: session.id,
        question_id: question.id,
        response_seconds: Math.round((Date.now() - questionStartedAt) / 1000),
      };
      if (button.hasAttribute("data-grade")) payload.quality = Number(button.dataset.grade);
      else if (componentAnswer) {
        const structured = componentAnswer();
        const isEmpty = structured == null ||
          (typeof structured === "object" && Object.values(structured).every((v) =>
            v == null || v === "" || v === -1 || (Array.isArray(v) && !v.length)));
        if (isEmpty) { api.toast?.("Réponds à la question d'abord."); button.disabled = false; return; }
        payload.answer = structured;
      } else payload.answer = body.querySelector("[data-answer]")?.value || "";
      button.disabled = true;
      try {
        const result = await api.apiLearning("session-answer", payload);
        answeredQuestion = question;
        session = result.session;
        feedback = result.result;
        revealed = false;
        render();
      } catch (error) {
        api.toast?.(error.message);
        button.disabled = false;
      }
    }));
    foot.querySelector("[data-next]")?.addEventListener("click", () => {
      if (session.progress?.queue?.length) {
        feedback = null;
        answeredQuestion = null;
        render();
      } else finish();
    });
  };
  if (deadline) {
    const originalClose = modal.close;
    modal.close = () => { clearInterval(timerId); originalClose(); };
    timerId = setInterval(() => {
      if (!modal.el.isConnected) { clearInterval(timerId); return; }
      const left = deadline - Date.now();
      const timerEl = modal.el.querySelector("[data-session-timer]");
      if (timerEl) {
        timerEl.textContent = left > 0 ? formatLeft(left) : "temps écoulé";
        timerEl.classList.toggle("is-over", left <= 0);
      }
      if (left <= 0) { clearInterval(timerId); finish(); }
    }, 1000);
  }
  if (session.status === "active" && !session.current_question) {
    finish();
  } else render();
}

// ---------- evaluation flag ----------
export async function toggleEvaluation(chapter) {
  const isAwaiting = chapter.awaiting_evaluation === true || Number(chapter.awaiting_evaluation) === 1;
  const next = isAwaiting ? 0 : 1;
  await updateChapter(chapter.lesson_id, { awaiting_evaluation: next });
  api.toast?.(next ? "Marqué en attente d'évaluation" : "Marque d'évaluation retirée");
}

// ---------- review menu (ALL spec methods, grouped by objective) ----------
import { REVIEW_CATEGORIES } from "/lib/review-methods.mjs";
export { REVIEW_CATEGORIES };

const GENERATOR_METHODS = new Set([
  "summary", "fiches", "mindmap", "table",
  "skim", "scan", "keywords", "outline_read", "synth_read",
  "course_outline", "concept_map", "timeline", "logic_tree", "glossary", "priorities",
  "fiche_definitions", "fiche_formulas", "fiche_method", "fiche_errors", "fiche_chrono", "fiche_theme",
  "smart_plan", "today_fiche",
]);

export function startReviewMethod(chapter, key, opts = {}) {
  if (key === "flashcards") return openLearningSession(chapter, "review", opts);
  if (key === "activities") return openTestSimulation(chapter);
  if (key === "spaced") return openSpacedReview(chapter);
  if (key === "error_journal" || key === "weekly_errors") {
    const scopedSubjectId = key === "weekly_errors" ? 0 : (Number(chapter.subject_id) || 0);
    return openSubjectErrorLog({
      subjectId: scopedSubjectId,
      subjectName: scopedSubjectId ? api.getSubjectName?.(scopedSubjectId) || "" : "",
      weekOnly: key === "weekly_errors",
    });
  }
  if (key === "global_synthesis") {
    return openGlobalSynthesis({
      subjectId: chapter.subject_id,
      subjectName: api.getSubjectName?.(chapter.subject_id) || "",
    });
  }
  return openLearnSession(chapter, key, null, opts);
}

// État « nœud franchi » pour les méthodes sans séance serveur (documents
// générés) — les séances interactives sont suivies via learning_sessions.
const pathDoneKey = (lessonId) => `lumaris-path-done:${lessonId}`;
function markPathDone(lessonId, key) {
  try {
    const o = JSON.parse(localStorage.getItem(pathDoneKey(lessonId)) || "{}");
    o[key] = Date.now();
    localStorage.setItem(pathDoneKey(lessonId), JSON.stringify(o));
  } catch {}
}
function pathDoneSet(lessonId) {
  try { return new Set(Object.keys(JSON.parse(localStorage.getItem(pathDoneKey(lessonId)) || "{}"))); }
  catch { return new Set(); }
}

export function openReviewMenu(chapter) {
  const flashCards = parseJSONField(chapter.flashcards)?.cards;
  const hasFlash = !!flashCards?.length;
  const hasActs = !!parseJSONField(chapter.tests)?.activities?.length;
  const plan = parseJSONField(chapter.review_plan);
  const today = new Date().toISOString().slice(0, 10);
  const dueFlash = hasFlash
    ? flashCards.filter((c) => {
        const d = /^\d{4}-\d{2}-\d{2}$/.test(c?.due || "") ? c.due : today;
        return d <= today;
      }).length
    : 0;
  // Forecast: earliest future due date across scheduled cards.
  const nextDue = hasFlash
    ? flashCards.map((c) => (/^\d{4}-\d{2}-\d{2}$/.test(c?.due || "") ? c.due : today))
        .filter((d) => d > today).sort()[0] || null
    : null;
  const descFor = (key) => {
    if (key === "flashcards") {
      if (!hasFlash) return "Pas encore de flashcards — générez-les d'abord";
      return dueFlash
        ? `${dueFlash} carte${dueFlash > 1 ? "s" : ""} à réviser — répétition espacée SM-2`
        : `Toutes les cartes sont à jour${nextDue ? ` — prochaine : ${nextDue}` : ""}`;
    }
    if (key === "activities") return hasActs ? "Test chronométré avec note /x et remarque de progression" : "Pas encore d'activités — générez-les d'abord";
    if (key === "spaced") return plan ? `${(plan.sessions || []).length} séances planifiées` : "Planifiez les révisions par semaine / intervalle";
    return null;
  };
  const disabledFor = (key) => (key === "flashcards" && !hasFlash) || (key === "activities" && !hasActs);

  // Mastery block — per-notion scores accumulated by learn sessions.
  let masteryHTML = "";
  let weakNotions = [];
  try {
    const m = typeof chapter.mastery === "string" ? JSON.parse(chapter.mastery) : chapter.mastery;
    const scores = Object.entries(m?.notion_scores || {});
    if (scores.length) {
      const weak = scores.filter(([, v]) => (v.score ?? 100) < 60).sort((a, b) => a[1].score - b[1].score).slice(0, 6);
      weakNotions = weak;
      masteryHTML = `
        <div class="ct-mastery">
          <div class="ct-mastery-head">
            <span class="ct-mastery-avg">Maîtrise ${m.avg ?? "—"} %</span>
            <span class="ct-mastery-count">${scores.length} notion${scores.length > 1 ? "s" : ""} évaluée${scores.length > 1 ? "s" : ""}</span>
          </div>
          ${weak.length ? `<div class="ct-mastery-weak">À retravailler : ${weak.map(([n, v]) => `<em>${esc(n)} (${v.score} %)</em>`).join(" · ")}</div>
            <button class="ws-btn ws-btn-ghost ct-gap-open" type="button" data-gaps>+ Ressources pour les lacunes</button>` : `<div class="ct-mastery-weak ok">Aucune notion fragile — tout est au-dessus de 60 %.</div>`}
        </div>`;
    }
  } catch {}

  // Icônes limitées à celles de lib/ui-icons.js.
  const METHOD_ICONS = {
    feynman: "graduation", guided: "brain", chunking: "list", examples: "flask",
    analogies: "link", socratic: "brain", dual_coding: "image", active_recall: "zap",
    spaced: "timer", targeted: "target", cumulative: "book", interleaving: "refresh",
    leitner: "clipboard", smart_plan: "clipboard",
    skim: "search", scan: "search", keywords: "star",
    outline_read: "list", synth_read: "book", reactivation: "zap",
    quick_check: "check-square", open_questions: "edit", true_false: "check",
    fill_blanks: "edit", reverse_questions: "undo", restatement: "book",
    diagnose: "microscope", activities: "timer",
    course_outline: "list", mindmap: "atom", concept_map: "link", table: "list",
    timeline: "timer", logic_tree: "list", glossary: "book",
    priorities: "star",
    exercises: "zap", direct_application: "target", problems: "warning",
    transfer: "external", pbl: "flask", learning_from_errors: "warning", synthesis_exercises: "atom",
    case_study: "folder", oral: "volume",
    summary: "clipboard", fiches: "book", fiche_theme: "star", fiche_definitions: "book",
    fiche_formulas: "atom", fiche_method: "list", fiche_errors: "warning", fiche_chrono: "timer",
    flashcards: "zap", immediate_recall: "zap", blurting: "cloud", mini_test: "check-square",
    today_fiche: "clipboard", prerequisites: "book",
    error_analysis: "microscope", gap_prediction: "target",
    error_journal: "warning", weekly_errors: "timer",
    global_synthesis: "graduation",
  };
  const methodIcon = (key) => METHOD_ICONS[key] || "book";

  const renderPath = (modal, sessData) => {
    const body = modal.el.querySelector(".ws-modal-body");
    const history = Array.isArray(sessData?.history) ? sessData.history : [];
    const points = Number(sessData?.points_total) || 0;
    const sessionCount = Number(sessData?.session_count) || 0;
    // Méthodes déjà pratiquées : method des séances + mapping activity_type.
    const TYPE_TO_METHOD = { review: "flashcards", exercise: "exercises", test: "activities", guided: "guided" };
    const doneSet = pathDoneSet(chapter.lesson_id);
    for (const s of history) {
      if (s?.method) doneSet.add(s.method);
      if (s?.activity_type && TYPE_TO_METHOD[s.activity_type]) doneSet.add(TYPE_TO_METHOD[s.activity_type]);
    }

    // Aplati le parcours dans l'ordre d'affichage.
    const flat = [];
    REVIEW_CATEGORIES.forEach((cat, ci) => cat.methods.forEach((m, mi) => flat.push({ cat: ci, mi, ...m })));
    let currentSet = false;
    const nodes = flat.map((m, gi) => {
      const locked = disabledFor(m.key);
      const done = !locked && doneSet.has(m.key);
      let state = "todo";
      if (locked) state = "locked";
      else if (done) state = "done";
      else if (!currentSet) { state = "current"; currentSet = true; }
      return { ...m, gi, state, locked };
    });
    const available = nodes.filter((n) => n.state !== "locked");
    const doneCount = nodes.filter((n) => n.state === "done").length;
    const pct = available.length ? Math.round((doneCount / available.length) * 100) : 0;

    const unitTitle = (t) => t.replace(/^\d+\s*·\s*/, "");
    body.innerHTML = `
      ${masteryHTML}
      <div class="ct-path">
        <div class="ct-path-head">
          <div class="ct-path-chap"><strong>${esc(chapter.lesson_name || "Chapitre")}</strong><span>Parcours d'apprentissage</span></div>
          <div class="ct-path-stats">
            <div class="ct-path-pct"><b>${pct} %</b><span>${doneCount}/${available.length} nœuds</span></div>
            <div class="ct-path-pct"><b>${points}</b><span>points</span></div>
            <div class="ct-path-pct"><b>${sessionCount}</b><span>séances</span></div>
          </div>
        </div>
        <div class="ct-path-bar"><i style="width:${pct}%"></i></div>
        <div class="ct-path-track" data-track>
          <svg class="ct-path-svg" data-svg aria-hidden="true"></svg>
          ${REVIEW_CATEGORIES.map((cat, ci) => {
            const catNodes = nodes.filter((n) => n.cat === ci);
            const catDone = catNodes.filter((n) => n.state === "done").length;
            const catAvail = catNodes.filter((n) => n.state !== "locked").length;
            return `
            <div class="ct-unit">
              <div class="ct-unit-banner"><span class="ct-unit-num">Unité ${ci + 1}</span><strong>${esc(unitTitle(cat.title))}</strong><em>${catDone}/${catAvail}</em></div>
              <div class="ct-unit-nodes">
                ${catNodes.map((n) => `
                <button class="ct-pnode pos-${n.gi % 3}" type="button" data-pick="${n.key}" ${n.locked ? "disabled" : ""} title="${esc(descFor(n.key) ?? n.desc)}">
                  <span class="ct-node ct-node-${n.state}">${n.state === "done" ? uiIcon("check", 26) : uiIcon(methodIcon(n.key), 26)}</span>
                  <span class="ct-node-label">${esc(n.label)}</span>
                </button>`).join("")}
              </div>
            </div>`;
          }).join("")}
        </div>
        <p class="ct-path-hint">Le nœud cerclé est le prochain à faire — les nœuds dorés sont déjà pratiqués.</p>
      </div>`;

    // Sentier : courbe sinueuse reliant les centres des nœuds, comme le
    // parcours Duolingo. Dessiné après layout pour avoir les vraies positions.
    requestAnimationFrame(() => {
      const track = body.querySelector("[data-track]");
      const svg = body.querySelector("[data-svg]");
      if (!track || !svg) return;
      const tr = track.getBoundingClientRect();
      const pts = [...track.querySelectorAll(".ct-pnode")].map((el) => {
        const r = el.querySelector(".ct-node").getBoundingClientRect();
        return { x: r.left - tr.left + r.width / 2, y: r.top - tr.top + r.height / 2 };
      });
      if (pts.length < 2) return;
      svg.setAttribute("width", track.scrollWidth);
      svg.setAttribute("height", track.scrollHeight);
      svg.setAttribute("viewBox", `0 0 ${track.scrollWidth} ${track.scrollHeight}`);
      let d = `M ${pts[0].x} ${pts[0].y}`;
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1], c = pts[i];
        const ym = (p.y + c.y) / 2;
        d += ` C ${p.x} ${ym}, ${c.x} ${ym}, ${c.x} ${c.y}`;
      }
      svg.innerHTML = `<path d="${d}" fill="none" stroke="rgba(140,236,255,.28)" stroke-width="10" stroke-linecap="round" stroke-dasharray="2 26"/>`;
    });

    body.querySelector("[data-gaps]")?.addEventListener("click", () => openGapActions(chapter, weakNotions));
    body.querySelectorAll("[data-pick]:not(:disabled)").forEach((b) => b.addEventListener("click", () => {
      modal.close();
      startReviewMethod(chapter, b.dataset.pick);
    }));
  };

  const modal = openModal({
    title: `Parcours — ${chapter.lesson_name || "chapitre"}`,
    wide: true,
    body: `<div class="ct-gen-loading"><div class="ct-gen-spinner"></div><p>Chargement du parcours…</p></div>`,
    onMount(m) {
      api.apiLearning("sessions", { lesson_id: chapter.lesson_id })
        .then((data) => { if (m.el.isConnected) renderPath(m, data); })
        .catch(() => { if (m.el.isConnected) renderPath(m, null); });
    },
  });
  return modal;
}

// Turn weak notions (lacunes) into durable resources: Quizlet/site links,
// gap-targeted flashcards, or a targeted review session.
function openGapActions(chapter, weak) {
  const names = weak.map(([n]) => n).filter(Boolean);
  if (!names.length) return;
  const focus = names.join(", ");
  openModal({
    title: `Lacunes — ${chapter.lesson_name || "chapitre"}`,
    body: `
      <p class="ct-note">Ces notions sont sous 60 % de maîtrise. Transforme-les en ressources durables ou attaque-les directement :</p>
      <div class="ct-gap-list">${weak.map(([n, v]) => `<span class="ct-gap-chip">${esc(n)} <em>${v?.score ?? "—"} %</em></span>`).join("")}</div>
      <div class="ct-gap-actions">
        <button class="ws-btn ws-btn-ghost" type="button" data-act="quizlet">+ Quizlet</button>
        <button class="ws-btn ws-btn-ghost" type="button" data-act="site">+ Site ressource</button>
        <button class="ws-btn ws-btn-ghost" type="button" data-act="cards">${uiIcon("zap", 13)} Flashcards ciblées</button>
        <button class="ws-btn ws-btn-primary" type="button" data-act="targeted">${uiIcon("target", 13)} Travailler les lacunes</button>
      </div>`,
    onMount(m) {
      const appendLine = async (key, url) => {
        const cur = String(chapter[key] || "").split("\n").map((s) => s.trim()).filter(Boolean);
        if (cur.some((u) => u === url)) return false;
        cur.push(url);
        const joined = cur.join("\n");
        await updateChapter(chapter.lesson_id, { [key]: joined });
        chapter[key] = joined;
        return true;
      };
      m.el.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", async () => {
        const act = b.dataset.act;
        if (act === "quizlet" || act === "site") {
          const url = (await lumarisPrompt(act === "quizlet" ? "URL du set Quizlet :" : "URL du site/ressource :")).trim();
          if (!url) return;
          try {
            const added = await appendLine(act === "quizlet" ? "linked_quizlets" : "linked_websites", url);
            b.textContent = added ? "Ajouté" : "Déjà lié";
            api.toast?.(added ? "Ressource liée au chapitre" : "Cette URL est déjà liée");
            api.reload?.();
          } catch (e) { api.toast?.(e.message); }
        } else if (act === "cards") {
          b.disabled = true;
          b.textContent = "Génération…";
          try {
            const res = await api.apiLearning("flashcards", { lesson_id: chapter.lesson_id, focus, append: true });
            b.textContent = `${res.added ?? 0} ajoutées (${res.count} total)`;
            api.toast?.(`${res.added ?? 0} flashcards ciblées ajoutées`);
            api.reload?.();
          } catch (e) { b.disabled = false; b.textContent = "Flashcards ciblées"; api.toast?.(e.message); }
        } else if (act === "targeted") {
          m.close();
          openLearnSession(chapter, "targeted");
        }
      }));
    },
  });
}

// AI-assisted course edit: describe the problem, the model rewrites only what
// is necessary and decides whether flashcards need regenerating.
export function openEditCourseModal(chapter) {
  const hasBody = !!String(chapter.body || "").trim();
  const hasRaw = !!(String(chapter.raw_lessons || "").trim() || String(chapter.raw_recorded_lessons || "").trim());
  // Brouillon persisté par chapitre : fermer la fenêtre conserve la
  // consigne et les cibles — rouvrir restaure exactement là où on en était.
  const draftKey = `lumaris-editcourse:${chapter.lesson_id}`;
  let draft = null;
  try { draft = JSON.parse(sessionStorage.getItem(draftKey) || "null"); } catch {}
  const draftTargets = Array.isArray(draft?.targets) ? draft.targets : null;
  const tgt = (name, def) => (draftTargets ? draftTargets.includes(name) : def);
  openModal({
    title: `Retoucher le cours — ${chapter.lesson_name || "chapitre"}`,
    wide: true,
    body: `
      <p class="ct-note">Explique le problème ou la modification souhaitée — y compris sur le <strong>texte importé</strong> (notes, vocal, PDF). L'IA réécrit <strong>uniquement le nécessaire</strong> — tout le reste du cours est conservé tel quel. Elle vérifie aussi si les flashcards sont impactées.</p>
      <label class="ws-field ws-field-wide"><span class="ws-field-label">Problème / modification souhaitée</span>
        <textarea data-instruction rows="5" placeholder="ex. La section sur les dérivées contient une erreur à la formule 3, il faut la corriger ; ou : ajoute un exemple concret sur…">${esc(draft?.instruction || "")}</textarea>
      </label>
      <div class="ws-field"><span class="ws-field-label">Éléments modifiables</span>
        <div class="ct-edit-targets">
          <label class="ct-edit-target"><input type="checkbox" data-target="body" ${hasBody && tgt("body", true) ? "checked" : ""} ${hasBody ? "" : "disabled"}> Cours généré</label>
          <label class="ct-edit-target"><input type="checkbox" data-target="raw_lessons" ${hasRaw && tgt("raw_lessons", true) ? "checked" : ""} ${hasRaw ? "" : "disabled"}> Texte importé (notes brutes)</label>
          <label class="ct-edit-target"><input type="checkbox" data-target="flashcards" ${tgt("flashcards", true) ? "checked" : ""}> Flashcards (si concernées)</label>
        </div>
        ${!hasBody && !hasRaw ? '<p class="ct-note">Ce chapitre ne contient encore ni cours ni texte brut — importe d\'abord une leçon.</p>' : ""}
      </div>`,
    foot: `
      <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
      <button class="ws-btn ws-btn-primary" type="button" data-go>Appliquer la modification</button>`,
    onMount(m) {
      // Sauvegarde du brouillon à chaque modification.
      const saveDraft = () => {
        try {
          sessionStorage.setItem(draftKey, JSON.stringify({
            instruction: m.el.querySelector("[data-instruction]")?.value || "",
            targets: [...m.el.querySelectorAll("[data-target]:checked")].map((c) => c.dataset.target),
          }));
        } catch {}
      };
      m.el.querySelector(".ws-modal-body").addEventListener("input", saveDraft);
      m.el.querySelector(".ws-modal-body").addEventListener("change", saveDraft);
      m.el.querySelector("[data-go]").addEventListener("click", async () => {
        const instruction = m.el.querySelector("[data-instruction]").value.trim();
        if (!instruction) { api.toast?.("Décris d'abord la modification"); return; }
        const targets = [...m.el.querySelectorAll("[data-target]:checked")].map((c) => c.dataset.target);
        if (!targets.length) { api.toast?.("Coche au moins un élément à modifier"); return; }
        const go = m.el.querySelector("[data-go]");
        go.disabled = true;
        go.textContent = "IA au travail…";
        try {
          const res = await api.apiLearning("edit-course", {
            lesson_id: chapter.lesson_id,
            course_date: chapter.session_date || "",
            instruction,
            targets,
          });
          try { sessionStorage.removeItem(draftKey); } catch {}
          m.close();
          const applied = Array.isArray(res.applied) && res.applied.length ? res.applied.join(" + ") : "rien";
          const flash = res.flashcards && res.flashcards !== "not_requested" ? ` — flashcards : ${res.flashcards}` : "";
          api.toast?.(`Cours modifié (${applied})${flash}`);
          api.reload?.();
          // Show the AI summary if there is one.
          if (res.summary) {
            openModal({
              title: "Résumé de la modification",
              body: `<div class="ct-debrief-summary">${renderAiMarkup(res.summary)}</div>
                <p class="ct-note">Éléments modifiés : <strong>${esc(applied)}</strong>${flash ? `<br>Flashcards : ${esc(res.flashcards)}` : ""}</p>`,
              foot: `<button class="ws-btn ws-btn-primary" type="button" data-close>Fermer</button>`,
            });
          }
        } catch (e) {
          go.disabled = false;
          go.textContent = "Appliquer la modification";
          api.toast?.(e.message);
        }
      });
    },
  });
}

// ---------- learn session: interactive tutoring or one-shot generator ----------
export function openLearnSession(chapter, methodKey, resumedSession = null, opts = {}) {
  const methodDef = REVIEW_CATEGORIES.flatMap((c) => c.methods).find((m) => m.key === methodKey);
  const label = methodDef?.label || methodKey;

  if (GENERATOR_METHODS.has(methodKey)) {
    const modal = openModal({
      title: `${label} — ${chapter.lesson_name || "chapitre"}`,
      wide: true,
      body: `<div class="ct-gen-loading"><div class="ct-gen-spinner"></div><p>Préparation du document avec l’IA…</p><p class="ct-note">La durée dépend du contenu et du service disponible.</p></div>`,
      foot: `<button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>`,
      onMount(m) {
        (async () => {
          try {
            const res = await api.apiLearning("learn", { lesson_id: chapter.lesson_id, method: methodKey });
            markPathDone(chapter.lesson_id, methodKey);
            const body = m.el.querySelector(".ws-modal-body");
            body.innerHTML = `
              <div class="ct-material">
                <div class="ct-material-bar">
                  <button class="ws-btn ws-btn-ghost" type="button" data-copy>⧉ Copier</button>
                  <button class="ws-btn ws-btn-ghost" type="button" data-regen>↻ Regénérer</button>
                </div>
                <div class="ct-material-doc">${renderAiMarkup(res.material || "")}</div>
              </div>`;
            body.querySelector("[data-copy]").addEventListener("click", async (e) => {
              const button = e.currentTarget;
              const copied = await copyAiText(res.material || "");
              button.textContent = copied ? "✓ Copié" : "Copie impossible";
              button.disabled = true;
              setTimeout(() => {
                if (!button.isConnected) return;
                button.textContent = "⧉ Copier";
                button.disabled = false;
              }, 1500);
            });
            body.querySelector("[data-regen]").addEventListener("click", () => { m.close(); openLearnSession(chapter, methodKey); });
          } catch (e) {
            m.el.querySelector(".ws-modal-body").innerHTML = `<p class="ct-note">Erreur : ${esc(e.message)}</p>`;
          }
        })();
      },
    });
    return modal;
  }

  // Séances interactives : l'IA génère des questions au format de la méthode
  // (session-start "guided") et l'élève répond question par question — plus
  // d'interface de chat. Les anciennes séances chat reprennent leur bilan.
  if (resumedSession) {
    showLearningSession(chapter, resumedSession);
    return null;
  }
  return openLearningSession(chapter, "guided", { ...opts, method: methodKey, title: label });
}

// Recap after a learn session: notion scores + AI recommendation.
function showDebrief(chapter, methodKey, debrief) {
  const notions = Array.isArray(debrief?.notions) ? debrief.notions : [];
  const rec = debrief?.recommendation;
  const recDef = rec?.method ? REVIEW_CATEGORIES.flatMap((c) => c.methods).find((x) => x.key === rec.method) : null;
  const weak = notions.filter((n) => (n.score ?? 100) < 60).sort((a, b) => (a.score ?? 0) - (b.score ?? 0)).slice(0, 6);
  const weakTuples = weak.map((n) => [n.notion, { score: n.score }]);
  openModal({
    title: `Bilan de séance — ${chapter.lesson_name || "chapitre"}`,
    wide: true,
    body: `
      ${debrief?.summary ? `<div class="ct-debrief-summary">${renderAiMarkup(debrief.summary)}</div>` : ""}
      ${debrief?.avg != null ? `<div class="ct-mastery-head"><span class="ct-mastery-avg">Maîtrise ${debrief.avg} %</span></div>` : ""}
      <div class="ct-debrief-notions">${notions.slice(0, 12).map((n) => {
        const pct = Math.max(0, Math.min(100, n.score ?? 0));
        const cls = pct < 40 ? "lo" : pct < 65 ? "mid" : "hi";
        return `<div class="ct-debrief-row">
          <span class="ct-debrief-name">${esc(n.notion)}</span>
          <span class="ct-debrief-bar"><i class="${cls}" style="width:${pct}%"></i></span>
          <span class="ct-debrief-score">${pct} %</span>
        </div>`;
      }).join("") || '<p class="ct-note">Aucune notion assez évaluée pour être notée.</p>'}</div>
      ${rec ? `<div class="ct-debrief-rec">
        <div class="ct-debrief-rec-title">Prochaine étape suggérée</div>
        <div class="ct-debrief-rec-body">${recDef ? `<strong>${esc(recDef.label)}</strong> — ` : ""}${esc(rec.focus || "")}</div>
      </div>` : ""}`,
    foot: `
      ${weak.length ? `<button class="ws-btn ws-btn-ghost" type="button" data-gaps>+ Ressources pour les ${weak.length} lacune${weak.length > 1 ? "s" : ""}</button>` : ""}
      ${recDef ? `<button class="ws-btn ws-btn-primary" type="button" data-go>Travailler : ${esc(recDef.label)}</button>` : ""}
      <button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>`,
    onMount(m) {
      m.el.querySelector("[data-gaps]")?.addEventListener("click", () => { m.close(); openGapActions(chapter, weakTuples); });
      m.el.querySelector("[data-go]")?.addEventListener("click", () => {
        m.close();
        openLearnSession(chapter, rec.method);
      });
    },
  });
}

// ---------- flashcard reviewer (SM-2 spaced repetition per card) ----------
const GRADES = [
  { q: 2, key: "partial", label: "↓ Peu compris", cls: "g-hard", hint: "rév. demain" },
  { q: 4, key: "understood", label: "→ Compris", cls: "g-good", hint: "intervalle normal" },
  { q: 5, key: "perfect", label: "↑ Parfait", cls: "g-easy", hint: "intervalle prolongé" },
];

function cardKey(c) { return String(c?.card_id || c?.front || "").trim().toLowerCase(); }

// Mirror of the backend SM-2 — used to preview the next interval and sort.
function sm2Next(card, q) {
  const ease = Number(card.ease) > 0 ? Number(card.ease) : 2.5;
  const interval = Math.max(0, Number(card.interval) || 0);
  const reps = Math.max(0, Number(card.reps) || 0);
  const lapses = Math.max(0, Number(card.lapses) || 0);
  q = Math.max(1, Math.min(5, Math.round(q)));
  let ni, nr = reps, ne = ease, nl = lapses;
  if (q < 3) { nr = 0; ni = 1; nl = lapses + 1; }
  else {
    nr = reps + 1;
    ni = nr === 1 ? 1 : nr === 2 ? 6 : Math.max(1, Math.round(interval * ease));
    ne = Math.max(1.3, ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  }
  return { interval: ni, ease: ne, reps: nr, lapses: nl };
}

function fmtDue(dateStr) {
  if (!dateStr) return "aujourd'hui";
  const t = new Date().toISOString().slice(0, 10);
  if (dateStr <= t) return "à réviser";
  const days = Math.round((new Date(`${dateStr}T12:00:00`) - new Date(`${t}T12:00:00`)) / 86400000);
  if (days <= 1) return "demain";
  if (days < 7) return `J+${days}`;
  return dateStr;
}

export function openFlashcardReview(chapter) {
  const parsed = parseJSONField(chapter.flashcards);
  let cards = (Array.isArray(parsed?.cards) ? parsed.cards : []).filter((c) => c?.front);
  if (!cards.length) { api.toast?.("Pas de flashcards sur ce chapitre"); return; }

  const today = new Date().toISOString().slice(0, 10);
  const isDue = (c) => {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(c?.due || "") ? c.due : today;
    return d <= today;
  };
  const dueCount = cards.filter(isDue).length;

  // Smart order: due cards first (shuffled), then scheduled-future cards.
  const dueCards = cards.filter(isDue).map((c) => ({ c, r: Math.random() })).sort((a, b) => a.r - b.r).map((x) => x.c);
  const futureCards = cards.filter((c) => !isDue(c)).map((c) => ({ c, r: Math.random() })).sort((a, b) => a.r - b.r).map((x) => x.c);
  cards = [...dueCards, ...futureCards];

  let i = 0, flipped = false, known = 0, graded = new Map(); // frontKey -> last grade
  const requeued = new Set(); // cards already re-queued once this session
  const totalCards = cards.length; // stable denominator across re-queue passes
  const timerKey = `lumaris_fc_timer_${chapter.lesson_id}`;
  const savedTimer = Number(localStorage.getItem(timerKey)) || 0;
  const modal = openModal({
    title: `Flashcards — ${i + 1}/${cards.length}`,
    body: `
      <div class="ct-flash">
        <div class="ct-flash-smart">
          <span class="ct-flash-due" data-due>${dueCount}/${totalCards} à réviser</span>
          <span class="ct-flash-next" data-nexthidden></span>
        </div>
        <div class="ct-tcfg">
          <label class="ws-field"><span class="ws-field-label">Temps par carte (s — 0 = désactivé)</span>
            <input type="number" data-timer min="0" max="600" value="${savedTimer}"></label>
        </div>
        <div class="ct-flash-card" data-card tabindex="0">
          <div class="ct-flash-inner" data-inner>
            <div class="ct-flash-face ct-flash-front" data-front></div>
            <div class="ct-flash-face ct-flash-back" data-back></div>
          </div>
        </div>
        <div class="ct-flash-meta" data-meta></div>
        <div class="ct-flash-foot">
          <div class="ct-timer" data-timer-display hidden>--:--</div>
          <div class="ct-flash-progress"><div class="ct-flash-bar" data-bar></div></div>
        </div>
        <div class="ct-flash-actions">
          ${GRADES.map((g) => `<button class="ws-btn ws-btn-ghost ct-grade ${g.cls}" type="button" data-g="${g.q}" disabled>${g.label}<em>${g.hint}</em></button>`).join("")}
        </div>
      </div>`,
    foot: `<button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>`,
    wide: true,
    onMount(m) {
      const card = m.el.querySelector("[data-card]");
      const inner = m.el.querySelector("[data-inner]");
      const front = m.el.querySelector("[data-front]");
      const back = m.el.querySelector("[data-back]");
      const bar = m.el.querySelector("[data-bar]");
      const title = m.el.querySelector(".ws-modal-head h2");
      const timerInput = m.el.querySelector("[data-timer]");
      const timerEl = m.el.querySelector("[data-timer-display]");
      const metaEl = m.el.querySelector("[data-meta]");
      const gradeBtns = [...m.el.querySelectorAll("[data-g]")];

      // Per-card countdown: auto-flips to the answer side at 0, once per card.
      let timerLeft = 0, timerIv = null, autoFlipped = false;
      const stopTimer = () => { clearInterval(timerIv); timerIv = null; timerEl.hidden = true; };
      const startTimer = () => {
        stopTimer();
        const secs = Math.max(0, Number(timerInput.value) || 0);
        if (!secs) return;
        timerLeft = secs; autoFlipped = false;
        timerEl.hidden = false;
        const tick = () => {
          if (!m.el.isConnected) { stopTimer(); return; }
          timerEl.textContent = fmtClock(timerLeft);
          timerEl.classList.toggle("is-low", timerLeft <= 5);
          if (timerLeft <= 0) {
            stopTimer();
            if (!flipped && !autoFlipped) { autoFlipped = true; flip(); }
            return;
          }
          timerLeft--;
        };
        tick();
        timerIv = setInterval(tick, 1000);
      };
      timerInput.addEventListener("change", () => {
        localStorage.setItem(timerKey, timerInput.value);
        startTimer(); // apply immediately to the current card too
      });

      const show = () => {
        flipped = false;
        inner.classList.remove("is-flipped");
        front.innerHTML = renderAiMarkup(cards[i].front || "");
        back.innerHTML = renderAiMarkup([
          cards[i].back,
          cards[i].hint ? `Indice : ${cards[i].hint}` : "",
          cards[i].ai_commentary ? `Note IA : ${cards[i].ai_commentary}` : "",
        ].filter(Boolean).join("\n\n"));
        title.textContent = `Flashcards — ${i + 1}/${cards.length}`;
        bar.style.width = `${(i / cards.length) * 100}%`;
        gradeBtns.forEach((b) => { b.disabled = true; });
        // Card meta: current schedule (Anki-style EF / interval / due).
        const s = {
          ease: Number(cards[i].ease) > 0 ? Number(cards[i].ease) : 2.5,
          interval: Math.max(0, Number(cards[i].interval) || 0),
          reps: Math.max(0, Number(cards[i].reps) || 0),
          lapses: Math.max(0, Number(cards[i].lapses) || 0),
          due: /^\d{4}-\d{2}-\d{2}$/.test(cards[i].due || "") ? cards[i].due : today,
        };
        const learn = cards[i].learn ? `${cards[i].learn} · ` : "";
        const schedule = s.reps || s.lapses
          ? `EF ${s.ease.toFixed(2)} · ${s.interval}j · ${s.reps} réussites${s.lapses ? ` · ${s.lapses} échec${s.lapses > 1 ? "s" : ""}` : ""} · prochaine : ${fmtDue(s.due)}`
          : "Nouvelle carte — jamais revue";
        metaEl.textContent = `${learn}${schedule}`;
        startTimer();
      };
      const flip = () => {
        flipped = !flipped;
        inner.classList.toggle("is-flipped", flipped);
        gradeBtns.forEach((b) => { b.disabled = !flipped; });
      };
      card.addEventListener("click", flip);
      card.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); flip(); } });
      // Arrow grading mirrors the requested self-assessment: right, down, up.
      m.el.addEventListener("keydown", (e) => {
        if (!flipped || e.target.closest("input,textarea")) return;
        const gradeByKey = { ArrowRight: "4", ArrowDown: "2", ArrowUp: "5", "1": "2", "2": "4", "3": "5" };
        const grade = gradeByKey[e.key];
        const btn = gradeBtns.find((b) => b.dataset.g === grade);
        if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
      });

      const persistGrades = async () => {
        if (!graded.size) return;
        try {
          const res = await api.apiLearning("review-log", {
            lesson_id: chapter.lesson_id,
            grades: [...graded.values()],
          });
          api.toast?.(`${res.updated} carte${res.updated > 1 ? "s" : ""} programmée${res.updated > 1 ? "s" : ""} — ${res.due} encore à réviser`);
        } catch (e) { api.toast?.(`Révisions non enregistrées : ${e.message}`); }
      };

      const finish = async () => {
        await persistGrades();
        m.el.querySelector(".ws-modal-body").innerHTML = `
          <div class="ct-done">
            <div class="ct-done-icon">${uiIcon("check", 26)}</div>
            <p><strong>${known}/${totalCards}</strong> cartes réussies</p>
            <p class="ct-done-sub">${graded.size} carte${graded.size > 1 ? "s" : ""} programmée${graded.size > 1 ? "s" : ""} selon la répétition espacée — seules les cartes dues reviendront.</p>
          </div>`;
        title.textContent = "Révision terminée";
        await api.reload?.();
      };

      const next = (q) => {
        const cardNow = cards[i];
        graded.set(cardKey(cardNow), {
          front: cardNow.front,
          card_id: cardNow.card_id,
          q,
        }); // last grade wins per card
        if (q >= 4) known++;
        // Re-queue failures once within the session (like before), they keep
        // their scheduled grade — a later pass may upgrade them.
        if (q < 3 && !requeued.has(cardKey(cardNow))) {
          requeued.add(cardKey(cardNow));
          const rest = cards.slice(i + 1);
          const already = new Set(rest.map(cardKey));
          if (!already.has(cardKey(cardNow))) cards.splice(i + 1, 0, cardNow);
        }
        i++;
        if (i >= cards.length) {
          finish();
          return;
        }
        show();
      };

      gradeBtns.forEach((b) => b.addEventListener("click", () => {
        if (!flipped) return;
        next(Number(b.dataset.g));
      }));
      show();
    },
  });
  return modal;
}

export function openGlobalSynthesis({ subjectId = 0, subjectName = "" } = {}) {
  const scope = subjectId ? ` — ${subjectName || "matière"}` : " — toutes les matières";
  return openModal({
    title: `Révision globale${scope}`,
    wide: true,
    body: `
      <div class="ct-global-setup">
        <p class="ct-note">Choisissez une période de cours datés, puis une méthode de rappel actif. Une semaine est sélectionnée par défaut.</p>
        ${weeklyErrorsPanelHTML(subjectId)}
        <label class="ws-field"><span class="ws-field-label">Cours des</span>
          <input type="number" data-period-amount min="1" max="52" value="1"></label>
        <label class="ws-field"><span class="ws-field-label">Unité</span>
          <select data-period-unit><option value="weeks" selected>semaine(s)</option><option value="days">jour(s)</option></select></label>
        <label class="ws-field"><span class="ws-field-label">Méthode</span>
          <select data-period-mode><option value="exercises" selected>Exercices rapides</option><option value="flashcards">Flashcards</option></select></label>
        <button class="ws-btn ws-btn-primary" type="button" data-start-synthesis>Préparer ma révision</button>
      </div>
      <div class="ct-global-result" data-synthesis-result hidden></div>`,
    foot: `<button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>`,
    onMount(modal) {
      const start = modal.el.querySelector("[data-start-synthesis]");
      const result = modal.el.querySelector("[data-synthesis-result]");
      modal.el.querySelector("[data-open-week-errors]")?.addEventListener("click", () => openSubjectErrorLog({ subjectId, subjectName, weekOnly: true }));
      start.addEventListener("click", async () => {
        const amount = Math.max(1, Math.min(52, Number(modal.el.querySelector("[data-period-amount]").value) || 1));
        const unit = modal.el.querySelector("[data-period-unit]").value === "days" ? "days" : "weeks";
        const mode = modal.el.querySelector("[data-period-mode]").value === "flashcards" ? "flashcards" : "exercises";
        start.disabled = true;
        result.hidden = false;
        result.innerHTML = `<div class="ct-synth-progress">
          <div class="ct-path-bar"><i data-synth-pct style="width:0%"></i></div>
          <p class="ct-note"><span data-synth-label>Lecture des cours…</span> — <strong data-synth-num>0 %</strong></p>
        </div>`;
        const setPct = (pct, label) => {
          const clamped = Math.max(0, Math.min(100, pct));
          const bar = result.querySelector("[data-synth-pct]");
          if (bar) bar.style.width = `${clamped}%`;
          const num = result.querySelector("[data-synth-num]");
          if (num) num.textContent = `${Math.round(clamped)} %`;
          const l = result.querySelector("[data-synth-label]");
          if (l) l.textContent = label;
        };
        try {
          const payload = { amount, unit, mode };
          if (subjectId) payload.subject_id = Number(subjectId);
          // Génération fractionnée : chaque étape est un appel IA plus petit
          // (moindre risque d'échec) et la barre affiche l'avancement réel.
          const session = mode === "exercises"
            ? await runSynthesisExercises(payload, setPct)
            : await runSynthesisFlashcards(payload, setPct);
          setPct(100, "Terminé");
          await renderGlobalSynthesis(modal, result, session);
        } catch (error) {
          result.innerHTML = `<p class="ct-error">${esc(error.message || "Impossible de préparer la synthèse.")}</p>`;
          start.disabled = false;
        }
      });
    },
  });
}

function parseErrorLog(value) {
  const parsed = parseJSONField(value, {});
  return parsed && Array.isArray(parsed.errors) ? parsed.errors : [];
}

function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function currentWeekRange() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  return { from: localDateKey(start), through: localDateKey(end) };
}

function errorInWeek(error, range) {
  return [String(error?.date || "").slice(0, 10), String(error?.last_seen || "").slice(0, 10)]
    .some((date) => /^\d{4}-\d\d-\d\d$/.test(date) && date >= range.from && date <= range.through);
}

function subjectErrorRows(subjectId = 0, weekOnly = false) {
  const subjects = (api.getSubjects?.() || []).filter((subject) => !subjectId || Number(subject.subject_id) === Number(subjectId));
  const chapters = api.getChapters?.() || [];
  const range = currentWeekRange();
  const rows = [];
  for (const subject of subjects) {
    const sid = Number(subject.subject_id);
    const chapterById = new Map(chapters.filter((chapter) => Number(chapter.subject_id) === sid)
      .map((chapter) => [Number(chapter.lesson_id), chapter]));
    for (const [index, error] of parseErrorLog(subject.error_log).entries()) {
      rows.push({
        ...error,
        id: String(error?.id || `subject-${sid}-${index}`),
        subject_id: sid,
        subject_name: subject.subject_name || "Matière",
        lesson_id: Number(error?.lesson_id) || null,
        lesson_name: error?.lesson_name || chapterById.get(Number(error?.lesson_id))?.lesson_name || "",
        _store: "subject",
      });
    }
    for (const chapter of chapterById.values()) {
      for (const [index, error] of parseErrorLog(chapter.error_log).entries()) {
        rows.push({
          ...error,
          id: String(error?.id || `chapter-${chapter.lesson_id}-${index}`),
          subject_id: sid,
          subject_name: subject.subject_name || "Matière",
          lesson_id: Number(chapter.lesson_id),
          lesson_name: chapter.lesson_name || "Chapitre",
          _store: "chapter",
        });
      }
    }
  }
  return rows.filter((entry) => !weekOnly || errorInWeek(entry, range))
    .sort((a, b) => String(b.last_seen || b.date || "").localeCompare(String(a.last_seen || a.date || "")) || String(a.notion || "").localeCompare(String(b.notion || ""), "fr"));
}

function errorDegreeLabel(value) {
  return ({ forte: "Forte", moyenne: "Moyenne", legere: "Légère" })[String(value || "").toLowerCase()] || "Moyenne";
}

function displayErrorDate(value) {
  const key = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(key)) return "Date inconnue";
  const date = new Date(`${key}T12:00:00`);
  return Number.isNaN(date.getTime()) ? key : new Intl.DateTimeFormat("fr-FR", {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
  }).format(date);
}

function errorCardHTML(error, { compact = false } = {}) {
  const degree = String(error.degree || "moyenne").toLowerCase();
  const difficulty = Number(error.difficulty);
  const answers = [
    error.given ? `<div><span>Réponse donnée</span><p>${esc(error.given)}</p></div>` : "",
    error.expected ? `<div><span>Réponse attendue</span><p>${esc(error.expected)}</p></div>` : "",
  ].filter(Boolean).join("");
  return `<article class="ct-error-entry${compact ? " is-compact" : ""}">
    <div class="ct-error-entry-top"><span class="ct-error-degree is-${esc(degree)}">${errorDegreeLabel(degree)}</span><strong>${esc(error.notion || "Notion à préciser")}</strong><time>${esc(displayErrorDate(error.last_seen || error.date))}</time></div>
    ${error.question ? `<p class="ct-error-question">${esc(error.question)}</p>` : ""}
    ${answers ? `<div class="ct-error-answers">${answers}</div>` : ""}
    ${error.feedback ? `<p class="ct-error-feedback">${esc(error.feedback)}</p>` : ""}
    <div class="ct-error-meta">${error.subject_name ? `<span>${esc(error.subject_name)}</span>` : ""}${error.lesson_name ? `<span>${esc(error.lesson_name)}</span>` : ""}${Number.isFinite(difficulty) && difficulty >= 1 && difficulty <= 5 ? `<span>Difficulté ${difficulty}/5</span>` : ""}${Number(error.count) > 1 ? `<span>×${Number(error.count)}</span>` : ""}${error.method ? `<span>${esc(error.method)}</span>` : ""}</div>
    ${!compact && error._store === "subject" && error.id ? `<button class="ws-icon-btn ct-error-delete" type="button" data-error-delete="${esc(error.id)}" data-error-subject="${Number(error.subject_id)}" title="Retirer cette erreur" aria-label="Retirer cette erreur">${uiIcon("x", 12)}</button>` : ""}
  </article>`;
}

export function subjectErrorSummaryHTML(subjectId) {
  const all = subjectErrorRows(subjectId, false);
  const weekly = subjectErrorRows(subjectId, true);
  return `<section class="ct-subject-errors">
    <div class="ct-subject-errors-head"><div><span class="ct-error-kicker">Journal d’apprentissage</span><h3>Erreurs de la matière</h3><p>${weekly.length} cette semaine · ${all.length} au total</p></div><button class="ws-btn ws-btn-ghost" type="button" data-subject-errors>Voir et ajouter</button></div>
    ${all.length ? `<div class="ct-error-preview">${all.slice(0, 3).map((error) => errorCardHTML(error, { compact: true })).join("")}</div>` : `<p class="ct-note">Les erreurs des séances et tes ajouts manuels apparaîtront ici.</p>`}
  </section>`;
}

function weeklyErrorsPanelHTML(subjectId = 0) {
  const range = currentWeekRange();
  const entries = subjectErrorRows(subjectId, true);
  const label = `${range.from} → ${range.through}`;
  return `<section class="ct-week-errors">
    <div class="ct-week-errors-head"><div><strong>Erreurs de la semaine</strong><span>${esc(label)} · du lundi au dimanche</span></div><button class="ws-btn ws-btn-ghost" type="button" data-open-week-errors>Voir le journal</button></div>
    ${entries.length ? `<div class="ct-error-preview">${entries.map((error) => errorCardHTML(error, { compact: true })).join("")}</div>` : `<p class="ct-note">Aucune erreur enregistrée cette semaine.</p>`}
  </section>`;
}

export function openSubjectErrorLog({ subjectId = 0, subjectName = "", weekOnly = false } = {}) {
  const fixedSubjectId = Number(subjectId) || 0;
  let selectedSubjectId = fixedSubjectId;
  let formSubjectId = fixedSubjectId;
  let showWeekOnly = weekOnly;
  let adding = false;
  return openModal({
    title: `${showWeekOnly ? "Erreurs de la semaine" : "Journal des erreurs"}${subjectName ? ` — ${subjectName}` : ""}`,
    wide: true,
    body: `<div data-error-journal></div>`,
    foot: `<button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>`,
    onMount(modal) {
      const journal = modal.el.querySelector("[data-error-journal]");
      const draw = () => {
        const subjects = api.getSubjects?.() || [];
        const targetSubjectId = fixedSubjectId || formSubjectId || selectedSubjectId || Number(subjects[0]?.subject_id) || 0;
        const formSubject = subjects.find((item) => Number(item.subject_id) === targetSubjectId);
        const chapters = (api.getChapters?.() || []).filter((item) => Number(item.subject_id) === targetSubjectId && !Number(item.is_book));
        const errors = subjectErrorRows(selectedSubjectId, showWeekOnly);
        const range = currentWeekRange();
        const addForm = adding && formSubject ? `<form class="ct-error-form" data-error-form>
          <div class="ct-error-form-head"><strong>Ajouter une erreur</strong><span>Les erreurs automatiques des séances s’ajoutent aussi au journal des chapitres.</span></div>
          ${fixedSubjectId ? "" : `<label class="ws-field"><span class="ws-field-label">Matière de l’erreur</span><select data-error-form-subject required>${subjects.map((item) => `<option value="${Number(item.subject_id)}" ${Number(item.subject_id) === targetSubjectId ? "selected" : ""}>${esc(item.subject_name || "Matière")}</option>`).join("")}</select></label>`}
          <label class="ws-field"><span class="ws-field-label">Chapitre associé (facultatif)</span><select data-error-lesson><option value="">Erreur générale de la matière</option>${chapters.map((item) => `<option value="${Number(item.lesson_id)}">${esc(item.lesson_name || "Chapitre")}</option>`).join("")}</select></label>
          <div class="ct-error-form-grid">
            <label class="ws-field"><span class="ws-field-label">Notion</span><input data-error-notion maxlength="240" required placeholder="Ex. dérivée d’un produit"></label>
            <label class="ws-field"><span class="ws-field-label">Date</span><input data-error-date type="date" value="${localDateKey(new Date())}" required></label>
            <label class="ws-field"><span class="ws-field-label">Gravité</span><select data-error-degree><option value="legere">Légère</option><option value="moyenne" selected>Moyenne</option><option value="forte">Forte</option></select></label>
            <label class="ws-field"><span class="ws-field-label">Difficulté (/5, facultatif)</span><select data-error-difficulty><option value="">Non évaluée</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}">${n}/5</option>`).join("")}</select></label>
            <label class="ws-field ct-error-form-wide"><span class="ws-field-label">Énoncé ou contexte de l’erreur</span><textarea data-error-question rows="2" maxlength="2400" required placeholder="Quelle question ou quelle étape t’a posé problème ?"></textarea></label>
            <label class="ws-field"><span class="ws-field-label">Réponse donnée (facultatif)</span><textarea data-error-given rows="2" maxlength="2400"></textarea></label>
            <label class="ws-field"><span class="ws-field-label">Réponse attendue (facultatif)</span><textarea data-error-expected rows="2" maxlength="2400"></textarea></label>
            <label class="ws-field ct-error-form-wide"><span class="ws-field-label">Correction ou conseil pour éviter l’erreur (facultatif)</span><textarea data-error-feedback rows="2" maxlength="2400"></textarea></label>
            <label class="ws-field"><span class="ws-field-label">Nombre de fois observée</span><input data-error-count type="number" min="1" max="100" value="1"></label>
            <label class="ws-field"><span class="ws-field-label">Méthode associée (facultatif)</span><input data-error-method maxlength="120" placeholder="Ex. exercice, flashcards"></label>
          </div>
          <div class="ct-error-form-actions"><button class="ws-btn ws-btn-ghost" type="button" data-error-cancel>Annuler</button><button class="ws-btn ws-btn-primary" type="submit" data-error-save>Enregistrer l’erreur</button></div>
        </form>` : "";
        journal.innerHTML = `${!fixedSubjectId ? `<label class="ws-field ct-error-subject-select"><span class="ws-field-label">Afficher</span><select data-error-filter><option value="0" ${selectedSubjectId === 0 ? "selected" : ""}>Toutes les matières</option>${subjects.map((item) => `<option value="${Number(item.subject_id)}" ${Number(item.subject_id) === selectedSubjectId ? "selected" : ""}>${esc(item.subject_name || "Matière")}</option>`).join("")}</select></label>` : ""}
          <div class="ct-error-journal-toolbar"><span>${showWeekOnly ? `${esc(range.from)} → ${esc(range.through)} · semaine en cours` : `${errors.length} erreur${errors.length > 1 ? "s" : ""}`}</span><div><button class="ws-btn ws-btn-ghost" type="button" data-error-range>${showWeekOnly ? "Tout l’historique" : "Cette semaine"}</button><button class="ws-btn ws-btn-primary" type="button" data-error-add>+ Ajouter une erreur</button></div></div>
          ${errors.length ? `<div class="ct-error-journal-list">${errors.map((error) => errorCardHTML(error)).join("")}</div>` : `<div class="ct-error-empty"><strong>Aucune erreur ${showWeekOnly ? "cette semaine" : "enregistrée"}.</strong><span>Les erreurs des séances terminées et celles ajoutées manuellement apparaîtront ici.</span></div>`}
          ${addForm}`;
      };
      draw();
      journal.addEventListener("change", (event) => {
        if (event.target.matches("[data-error-filter]")) {
          selectedSubjectId = Number(event.target.value) || 0;
          if (selectedSubjectId) formSubjectId = selectedSubjectId;
          draw();
        } else if (event.target.matches("[data-error-form-subject]")) {
          formSubjectId = Number(event.target.value) || 0;
          draw();
        }
      });
      journal.addEventListener("click", async (event) => {
        if (event.target.closest("[data-error-add]")) {
          if (!fixedSubjectId) formSubjectId = selectedSubjectId || Number(api.getSubjects?.()?.[0]?.subject_id) || 0;
          adding = true; draw(); journal.querySelector("[data-error-notion]")?.focus(); return;
        }
        if (event.target.closest("[data-error-cancel]")) { adding = false; draw(); return; }
        if (event.target.closest("[data-error-range]")) { showWeekOnly = !showWeekOnly; draw(); return; }
        const remove = event.target.closest("[data-error-delete]");
        if (remove) {
          remove.disabled = true;
          try {
            await api.apiSubjects("delete-subject-error", { subject_id: Number(remove.dataset.errorSubject), error_id: remove.dataset.errorDelete });
            await api.reload?.();
            draw();
          } catch (error) { api.toast?.(error.message || "Suppression impossible"); remove.disabled = false; }
        }
      });
      journal.addEventListener("submit", async (event) => {
        const form = event.target.closest("[data-error-form]");
        if (!form) return;
        event.preventDefault();
        const button = form.querySelector("[data-error-save]");
        const targetSubjectId = fixedSubjectId || Number(form.querySelector("[data-error-form-subject]")?.value) || formSubjectId || selectedSubjectId;
        const error = {
          lesson_id: Number(form.querySelector("[data-error-lesson]")?.value) || null,
          notion: form.querySelector("[data-error-notion]")?.value.trim() || "",
          question: form.querySelector("[data-error-question]")?.value.trim() || "",
          given: form.querySelector("[data-error-given]")?.value.trim() || "",
          expected: form.querySelector("[data-error-expected]")?.value.trim() || "",
          feedback: form.querySelector("[data-error-feedback]")?.value.trim() || "",
          degree: form.querySelector("[data-error-degree]")?.value || "moyenne",
          difficulty: form.querySelector("[data-error-difficulty]")?.value || null,
          date: form.querySelector("[data-error-date]")?.value || localDateKey(new Date()),
          count: Number(form.querySelector("[data-error-count]")?.value) || 1,
          method: form.querySelector("[data-error-method]")?.value.trim() || "",
        };
        if (!targetSubjectId) { api.toast?.("Choisis une matière."); return; }
        button.disabled = true;
        button.textContent = "Enregistrement…";
        try {
          await api.apiSubjects("add-subject-error", { subject_id: targetSubjectId, error });
          await api.reload?.();
          adding = false;
          api.toast?.("Erreur ajoutée au journal de la matière");
          draw();
        } catch (error) {
          api.toast?.(error.message || "Ajout impossible");
          button.disabled = false;
          button.textContent = "Enregistrer l’erreur";
        }
      });
    },
  });
}

// Pilotage fractionné de la synthèse : le worker expose des étapes
// ("summary" puis "exercises"/"cards" par lots) pour éviter les réponses
// JSON trop grosses qui faisaient échouer la génération.
async function runSynthesisExercises(payload, setPct) {
  setPct(8, "Synthèse et plan d'exercices…");
  const s1 = await api.apiLearning("synthesis", { ...payload, step: "summary" });
  const plan = Array.isArray(s1.plan) ? s1.plan : [];
  const batches = [];
  for (let i = 0; i < plan.length; i += 3) batches.push(plan.slice(i, i + 3));
  if (!batches.length) throw new Error("L'IA n'a pas planifié d'exercices");
  const exercises = [];
  for (let i = 0; i < batches.length; i++) {
    const from = i * 3 + 1;
    const to = Math.min(plan.length, (i + 1) * 3);
    setPct(12 + Math.round(80 * (i / batches.length)), `Exercices ${from}–${to} sur ${plan.length}…`);
    const r = await api.apiLearning("synthesis", { ...payload, step: "exercises", items: batches[i] });
    exercises.push(...(Array.isArray(r.exercises) ? r.exercises : []));
  }
  return { ...s1, exercises };
}

async function runSynthesisFlashcards(payload, setPct) {
  setPct(8, "Synthèse des cours…");
  const s1 = await api.apiLearning("synthesis", { ...payload, step: "summary" });
  const missing = Array.isArray(s1.missing) ? s1.missing : [];
  const cards = Array.isArray(s1.existing_cards) ? [...s1.existing_cards] : [];
  if (!missing.length) {
    if (!cards.length) throw new Error("Aucune flashcard disponible dans cette période.");
    return { ...s1, cards };
  }
  const batches = [];
  for (let i = 0; i < missing.length; i += 3) batches.push(missing.slice(i, i + 3));
  for (let i = 0; i < batches.length; i++) {
    const from = i * 3 + 1;
    const to = Math.min(missing.length, (i + 1) * 3);
    setPct(12 + Math.round(80 * (i / batches.length)), `Flashcards — séances ${from}–${to} sur ${missing.length}…`);
    const r = await api.apiLearning("synthesis", { ...payload, step: "cards", sessions: batches[i] });
    cards.push(...(Array.isArray(r.cards) ? r.cards : []));
  }
  if (!cards.length) throw new Error("Aucune flashcard produite pour cette période.");
  return { ...s1, cards };
}

async function renderGlobalSynthesis(modal, result, session) {
  const difficulties = String(session.difficulties || "").trim();
  const summary = `<section class="ct-global-summary">
    <h3>Synthèse · ${esc(session.from || "")} → ${esc(session.through || "")}</h3>
    ${renderAiMarkup(session.summary || "")}
    ${difficulties ? `<div class="ct-global-difficulties">
      <h4>Ce qui ne va pas — points de vigilance</h4>
      ${renderAiMarkup(difficulties)}
    </div>` : ""}
    <p class="ct-note">${(session.lessons || []).length} séance(s) incluse(s) · méthode : Révision globale</p>
    ${Number(session.undated_count) ? `<p class="ct-note">ℹ ${Number(session.undated_count)} chapitre(s) avec un cours sans date fiable ne sont pas inclus.</p>` : ""}
  </section>`;

  if (session.mode === "flashcards") {
    const cards = Array.isArray(session.cards) ? session.cards : [];
    if (!cards.length) throw new Error("Aucune flashcard disponible dans cette période.");
    let index = 0;
    let flipped = false;
    const draw = (finished = false) => {
      if (finished) {
        result.innerHTML = `${summary}<div class="ct-done"><div class="ct-done-icon">${uiIcon("check", 26)}</div><p><strong>${cards.length}</strong> cartes révisées</p></div>`;
        api.reload?.();
        return;
      }
      const card = cards[index];
      result.innerHTML = `${summary}
        <div class="ct-global-card">
          <div class="ct-flash-smart"><span>${index + 1}/${cards.length}</span><span>${esc(card.source_lesson_name || "")} · ${esc(card.source_date || "")}</span></div>
          <div class="ct-global-card-face">
            <strong>${renderAiMarkup(card.learn || "Notion du cours")}</strong>
            <div>${renderAiMarkup(card.front || "")}</div>
            ${flipped ? `<div class="ct-global-answer"><div>${renderAiMarkup(card.back || "")}</div>
              ${card.hint ? `<p><strong>Indice :</strong> ${renderAiMarkup(card.hint)}</p>` : ""}
              ${card.ai_commentary ? `<p class="ct-note"><strong>Note IA :</strong> ${renderAiMarkup(card.ai_commentary)}</p>` : ""}</div>` : ""}
          </div>
          ${flipped ? `<div class="ct-flash-actions">
            <button class="ws-btn ws-btn-ghost ct-grade g-hard" type="button" data-synthesis-grade="2">↓ Peu compris</button>
            <button class="ws-btn ws-btn-ghost ct-grade g-good" type="button" data-synthesis-grade="4">→ Compris</button>
            <button class="ws-btn ws-btn-ghost ct-grade g-easy" type="button" data-synthesis-grade="5">↑ Parfait</button>
          </div>` : `<button class="ws-btn ws-btn-primary" type="button" data-synthesis-flip>Afficher la réponse</button>`}
          <div class="ct-flash-progress"><div class="ct-flash-bar" style="width:${Math.round(index / cards.length * 100)}%"></div></div>
        </div>`;
    };
    result.addEventListener("click", async (event) => {
      if (event.target.closest("[data-synthesis-flip]")) {
        flipped = true;
        draw();
        return;
      }
      const gradeButton = event.target.closest("[data-synthesis-grade]");
      if (!gradeButton || !flipped) return;
      const card = cards[index];
      gradeButton.disabled = true;
      try {
        await api.apiLearning("review-log", {
          lesson_id: Number(card.source_lesson_id),
          grades: [{ card_id: card.card_id, front: card.front, q: Number(gradeButton.dataset.synthesisGrade) }],
        });
        index++;
        flipped = false;
        draw(index >= cards.length);
      } catch (error) {
        result.querySelectorAll("[data-synthesis-grade]").forEach((button) => { button.disabled = false; });
        let message = result.querySelector("[data-synthesis-error]");
        if (!message) {
          message = document.createElement("p");
          message.className = "ct-error";
          message.dataset.synthesisError = "";
          result.querySelector(".ct-global-card")?.append(message);
        }
        if (message) message.textContent = `Révision non enregistrée : ${error.message}`;
      }
    });
    modal.el.addEventListener("keydown", (event) => {
      if (!flipped || event.target.closest("input,textarea,select")) return;
      const grade = { ArrowRight: "4", ArrowDown: "2", ArrowUp: "5" }[event.key];
      const button = grade && result.querySelector(`[data-synthesis-grade="${grade}"]`);
      if (button && !button.disabled) { event.preventDefault(); button.click(); }
    });
    draw();
    return;
  }

  const exercises = Array.isArray(session.exercises) ? session.exercises : [];
  if (!exercises.length) throw new Error("Aucun exercice n'a été produit pour cette synthèse.");
  let index = 0;
  let exComponent = null;
  // Réponse notée par l'IA (comme le runner d'activités) ou corrigé juste révélé.
  let exFb = null;
  let exRevealed = false;
  let exBusy = false;
  let exDraft = "";
  const gradable = (ex) => ex && ex.answer !== undefined && ex.answer !== null;

  const draw = () => {
    exComponent?.destroy?.();
    exComponent = null;
    const exercise = exercises[index];
    const qFormat = String(exercise.format || "");
    const qDetails = exercise.details && typeof exercise.details === "object" ? exercise.details : {};
    // Même déduplication que les séances : activity.instruction === question
    // pour les exercices interactifs → titre distinct + instruction hôte.
    const exAct = exercise.activity?.component ? exercise.activity : null;
    const exInstr = String(exAct?.instruction || "").trim();
    const exTitle = String(exAct?.title || "").trim();
    const exTitleDistinct = !!exAct && !!exTitle && (!exInstr || (exTitle !== exInstr && !exInstr.startsWith(exTitle)));
    let qHtml;
    if (exAct) {
      qHtml = `${exTitleDistinct ? `<div class="ct-q-kicker">${esc(exTitle)}</div>` : ""}<div data-ex-instr></div>`;
    } else if (qFormat === "BigText") {
      qHtml = `<div class="ct-q-bigtext">${qDetails.kicker ? `<div class="ct-q-kicker">${esc(qDetails.kicker)}</div>` : ""}${renderAiMarkup(exercise.question || "")}</div>`;
    } else if (qFormat === "Image") {
      const imgSrc = typeof qDetails.image === "string" && /^https?:\/\//.test(qDetails.image) ? qDetails.image : null;
      qHtml = `${imgSrc ? `<img class="ct-q-img" src="${esc(imgSrc)}" alt="">` : ""}
        <div>${renderAiMarkup(exercise.question || "")}</div>
        ${qDetails.caption ? `<div class="ct-note">${esc(qDetails.caption)}</div>` : ""}`;
    } else {
      qHtml = `<div>${renderAiMarkup(exercise.question || "")}</div>`;
    }
    const showAnswer = !!exFb || exRevealed;
    result.innerHTML = `${summary}
      <div class="ct-global-card${qFormat && qFormat !== "RichText" ? ` ct-q-${esc(qFormat.toLowerCase())}` : ""}">
        <div class="ct-flash-smart"><span>Exercice ${index + 1}/${exercises.length}</span><span>${esc(exercise.source_date || "")}</span></div>
        <div class="ct-global-card-face">
          ${qHtml}
          ${showAnswer ? `<div class="ct-global-answer">${answerToHtml(exercise.answer)}
              ${exercise.hint ? `<p><strong>Indice :</strong> ${renderAiMarkup(exercise.hint)}</p>` : ""}
              ${exercise.explanation ? `<p><strong>Correction :</strong> ${renderAiMarkup(exercise.explanation)}</p>` : ""}</div>` : ""}
          ${!showAnswer ? (exercise.activity?.component
            ? `<div data-ex-component></div>`
            : `<textarea data-ex-answer class="ct-ex-answer" rows="3" placeholder="Écris ta réponse — l'IA la corrigera…">${esc(exDraft)}</textarea>`) : ""}
          ${exFb ? `<div class="ar-feedback ${exFb.correct ? "ok" : "ko"}">
            <div class="ar-fb-head">${exFb.correct ? `${uiIcon("check", 13)} Correct` : `${uiIcon("x", 13)} À retravailler`}${exFb.score != null ? ` · ${exFb.score}/100` : ""}</div>
            <div class="ar-fb-comment">${renderAiMarkup(exFb.comment || "")}</div>
            ${exFb.hint ? `<div class="ar-fb-hint">${uiIcon("bulb", 13)} ${renderAiMarkup(exFb.hint)}</div>` : ""}
          </div>` : ""}
        </div>
        <div class="ct-flash-actions">
          ${!showAnswer
            ? `${gradable(exercise) ? `<button class="ws-btn ws-btn-ghost" type="button" data-skip-ex>Voir le corrigé</button>` : ""}
               <button class="ws-btn ws-btn-primary" type="button" data-check-ex ${exBusy || !gradable(exercise) ? "disabled" : ""}>${exBusy ? "Correction…" : "Valider"}</button>`
            : `<button class="ws-btn ws-btn-primary" type="button" data-next-exercise>${index + 1 === exercises.length ? "Terminer" : "Exercice suivant"}</button>`}
        </div>
        <div class="ct-flash-progress"><div class="ct-flash-bar" style="width:${Math.round((index + (showAnswer ? 1 : 0)) / exercises.length * 100)}%"></div></div>
      </div>`;
    const host = result.querySelector("[data-ex-component]");
    if (host) {
      exComponent = mountActivityComponent(exercise.activity);
      host.appendChild(exComponent.node);
      const instrHost = result.querySelector("[data-ex-instr]");
      if (instrHost) {
        instrHost.innerHTML = exComponent.consumedInstruction
          ? ""
          : renderAiMarkup(exInstr || exercise.question || "");
      }
    }
  };

  result.addEventListener("click", async (event) => {
    if (event.target.closest("[data-skip-ex]")) { exRevealed = true; draw(); return; }
    if (event.target.closest("[data-next-exercise]")) {
      index++;
      exFb = null; exRevealed = false; exBusy = false; exDraft = "";
      if (index >= exercises.length) {
        result.innerHTML = `${summary}<div class="ct-done"><div class="ct-done-icon">${uiIcon("check", 26)}</div><p>${exercises.length} exercices terminés</p></div>`;
      } else draw();
      return;
    }
    const checkBtn = event.target.closest("[data-check-ex]");
    if (!checkBtn || exBusy) return;
    const exercise = exercises[index];
    // Réponse : composant interactif ou champ libre — comme le runner d'activités.
    let answer = "";
    if (exercise.activity?.component && exComponent) {
      try { answer = exComponent.getAnswer() || {}; } catch { answer = {}; }
    } else {
      const ta = result.querySelector("[data-ex-answer]");
      answer = ta?.value ?? "";
      exDraft = answer;
    }
    const isEmpty = answer == null || answer === "" ||
      (typeof answer === "object" && Object.values(answer).every((v) =>
        v == null || v === "" || v === -1 || (Array.isArray(v) && !v.length)));
    if (isEmpty) { api.toast?.("Réponds à l'exercice d'abord."); return; }
    exBusy = true;
    draw();
    try {
      const fb = await api.apiLearning("feedback", {
        component: exercise.activity?.component || "FreeText",
        instruction: exercise.question || exercise.instruction || "",
        expected: exercise.answer,
        answer,
        context: exercise.explanation || "",
      });
      exFb = { correct: !!fb.correct, score: fb.score ?? null, comment: fb.comment || "", hint: fb.hint || null };
    } catch (error) {
      api.toast?.(`Correction impossible : ${error.message}`);
    } finally {
      exBusy = false;
      draw();
    }
  });
  result.addEventListener("input", (event) => {
    if (event.target.matches?.("[data-ex-answer]")) exDraft = event.target.value;
  });
  draw();
}

// ---------- spaced repetition planner ----------
function addDays(dateStr, days) {
  const d = dateStr ? new Date(`${dateStr}T12:00:00`) : new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function openSpacedReview(chapter) {
  let plan = parseJSONField(chapter.review_plan) || { interval_days: 3, sessions: [] };
  const startDate = chapter.session_date || new Date().toISOString().slice(0, 10);

  const modal = openModal({
    title: `Révision espacée — ${chapter.lesson_name || "chapitre"}`,
    wide: true,
    body: `
      <div class="ct-spaced">
        <div class="ct-spaced-form">
          <label class="ws-field"><span class="ws-field-label">Date de début (date de séance)</span>
            ${lumarisDateField({ id: "ct_start", value: startDate, mode: "date", attrs: "data-start" })}</label>
          <label class="ws-field"><span class="ws-field-label">Intervalle entre séances (jours)</span>
            <input type="number" data-interval min="1" max="30" value="${plan.interval_days || 3}"></label>
          <label class="ws-field"><span class="ws-field-label">Nombre de séances</span>
            <input type="number" data-count min="1" max="52" value="${(plan.sessions || []).length || 8}"></label>
          <label class="ws-field"><span class="ws-field-label">Durée de séance (min — chrono)</span>
            <input type="number" data-session-min min="1" max="480" value="${plan.session_minutes || 20}"></label>
          <button class="ws-btn ws-btn-primary" type="button" data-gen>Générer le plan</button>
        </div>
        <div class="ct-spaced-list" data-list>${renderSessionList(plan.sessions || [], plan)}</div>
      </div>`,
    foot: `<button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>`,
    onMount(m) {
      const list = m.el.querySelector("[data-list]");
      m.el.querySelector("[data-gen]").addEventListener("click", async () => {
        const start = m.el.querySelector("[data-start]").value || startDate;
        const interval = Math.max(1, Number(m.el.querySelector("[data-interval]").value) || 3);
        const count = Math.min(52, Math.max(1, Number(m.el.querySelector("[data-count]").value) || 8));
        const sessionMin = Math.min(480, Math.max(1, Number(m.el.querySelector("[data-session-min]").value) || 20));
        const sessions = Array.from({ length: count }, (_, i) => ({
          n: i + 1, date: addDays(start, i * interval), done: false,
        }));
        plan = { interval_days: interval, session_minutes: sessionMin, sessions };
        list.innerHTML = renderSessionList(sessions, plan);
        try {
          await updateChapter(chapter.lesson_id, { review_plan: JSON.stringify(plan), session_date: start });
          api.toast?.(`Plan de révision enregistré — ${count} séances tous les ${interval} j`);
        } catch (e) { api.toast?.(e.message); }
      });
      const markDone = async (idx) => {
        const sessions = plan.sessions || [];
        if (!sessions[idx]) return;
        const wasDone = !!sessions[idx].done;
        sessions[idx].done = true;
        list.innerHTML = renderSessionList(sessions, plan);
        try {
          await updateChapter(chapter.lesson_id, { review_plan: JSON.stringify(plan) });
          api.toast?.(`Séance #${sessions[idx].n} terminée `);
        } catch (e) {
          sessions[idx].done = wasDone;
          list.innerHTML = renderSessionList(sessions, plan);
          api.toast?.(e.message);
        }
      };

      list.addEventListener("click", async (e) => {
        const run = e.target.closest("[data-run]");
        if (run) {
          const idx = Number(run.dataset.run);
          const s = (plan.sessions || [])[idx];
          if (s) openSessionRunner(s, plan.session_minutes || 20, () => markDone(idx));
          return;
        }
        const btn = e.target.closest("[data-toggle]");
        if (!btn) return;
        const idx = Number(btn.dataset.toggle);
        const sessions = plan.sessions || [];
        if (!sessions[idx]) return;
        const wasDone = !!sessions[idx].done;
        sessions[idx].done = !sessions[idx].done;
        list.innerHTML = renderSessionList(sessions, plan);
        try {
          await updateChapter(chapter.lesson_id, { review_plan: JSON.stringify(plan) });
        } catch (e) {
          sessions[idx].done = wasDone;
          list.innerHTML = renderSessionList(sessions, plan);
          api.toast?.(e.message);
        }
      });
    },
  });
  return modal;
}

function renderSessionList(sessions, plan) {
  if (!sessions.length) return `<p class="ct-note">Pas encore de plan — choisissez un intervalle et générez-en un.</p>`;
  const today = (() => { const d = new Date(); const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; })();
  return sessions.map((s, i) => {
    const due = !s.done && s.date <= today;
    return `
    <div class="ct-sess ${s.done ? "is-done" : ""}" data-sess>
      <span class="ct-sess-n">#${s.n}</span>
      <span class="ct-sess-date">${esc(s.date)}${due ? ' <em class="ct-sess-due">à faire</em>' : ""}</span>
      ${due ? `<button class="ws-icon-btn" type="button" data-run="${i}" title="Lancer un chrono de séance">${uiIcon("play", 13)}</button>` : ""}
      <button class="ws-icon-btn" type="button" data-toggle="${i}" title="Marquer comme fait">${s.done ? uiIcon("check", 13) : uiIcon("square", 12)}</button>
    </div>`;
  }).join("");
}

// ---------- session runner: custom countdown for a spaced-review session ----------
function fmtClock(s) {
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.max(0, s % 60)).padStart(2, "0")}`;
}

function openSessionRunner(session, minutes, onFinish) {
  let total = Math.max(1, Number(minutes) || 20) * 60;
  let left = total, iv = null, running = false, finished = false;

  const modal = openModal({
    title: `Séance #${session.n} — ${esc(session.date)}`,
    body: `
      <div class="ct-runner">
        <div class="ct-runner-time" data-time>${fmtClock(left)}</div>
        <div class="ct-runner-bar"><div class="ct-runner-fill" data-fill style="width:0%"></div></div>
        <div class="ct-runner-ctrl">
          <label class="ws-field"><span class="ws-field-label">Durée (minutes)</span>
            <input type="number" data-dur min="1" max="480" value="${Math.round(total / 60)}"></label>
          <div class="ct-runner-btns">
            <button class="ws-btn ws-btn-primary" type="button" data-toggle>${uiIcon("play", 13)} Démarrer</button>
            <button class="ws-btn ws-btn-ghost" type="button" data-restart>${uiIcon("rotate-ccw", 13)}</button>
          </div>
        </div>
        <p class="ct-note" data-status>Révisez le cours de votre côté — le chrono se cale sur la durée choisie.</p>
      </div>`,
    foot: `
      <button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>
      <button class="ws-btn ws-btn-primary" type="button" data-finish>${uiIcon("check", 13)} Marquer comme faite</button>`,
    onMount(m) {
      const timeEl = m.el.querySelector("[data-time]");
      const fill = m.el.querySelector("[data-fill]");
      const status = m.el.querySelector("[data-status]");
      const durInput = m.el.querySelector("[data-dur]");
      const toggleBtn = m.el.querySelector("[data-toggle]");
      const finishBtn = m.el.querySelector("[data-finish]");

      const render = () => {
        timeEl.textContent = fmtClock(left);
        fill.style.width = `${total ? ((total - left) / total) * 100 : 0}%`;
        timeEl.classList.toggle("is-low", running && left <= 60);
      };
      const stop = () => { clearInterval(iv); iv = null; running = false; toggleBtn.textContent = "Démarrer"; };
      const finish = (auto) => {
        if (finished) return;
        finished = true;
        stop();
        left = 0; render();
        status.textContent = auto ? "Temps écoulé — séance terminée." : "Séance clôturée.";
        onFinish?.();
        if (auto) setTimeout(() => { if (m.el.isConnected) m.close(); }, 2200);
      };
      const tick = () => {
        if (!m.el.isConnected) { stop(); return; }
        left--;
        if (left <= 0) { finish(true); return; }
        render();
      };

      toggleBtn.addEventListener("click", () => {
        if (running) { stop(); render(); return; }
        if (finished) return;
        running = true;
        toggleBtn.textContent = "Pause";
        iv = setInterval(tick, 1000);
      });
      m.el.querySelector("[data-restart]").addEventListener("click", () => {
        if (finished) return;
        stop();
        total = Math.max(1, Number(durInput.value) || 20) * 60;
        left = total;
        status.textContent = "Révisez le cours de votre côté — le chrono se cale sur la durée choisie.";
        render();
      });
      durInput.addEventListener("change", () => {
        if (running || finished) return;
        total = Math.max(1, Number(durInput.value) || 20) * 60;
        left = total;
        render();
      });
      finishBtn.addEventListener("click", () => finish(false));
      render();
    },
  });
  return modal;
}

// ---------- Examen blanc (notation /x + max duration + progression remark) ----------
export function openTestSimulation(chapter, resumedSession = null) {
  const parsed = parseJSONField(chapter.tests);
  const list = Array.isArray(parsed?.activities) ? parsed.activities : [];
  if (!list.length && !resumedSession) { api.toast?.("Pas encore d'activités — générez-les d'abord"); return; }
  const launch = (session, notation, maxMinutes) => {
    const questions = session?.content?.questions;
    const activities = Array.isArray(questions)
      ? questions.map((question) => question.activity).filter(Boolean)
      : list;
    const options = session?.content?.options || {};
    api.onRunTest?.(activities, chapter, {
      notation: Number(options.notation) || notation,
      maxMinutes: options.max_minutes || maxMinutes,
      learningSession: session,
    });
  };
  if (resumedSession) {
    const options = resumedSession.content?.options || {};
    launch(resumedSession, Number(options.notation) || 20, options.max_minutes || null);
    return;
  }
  openModal({
    title: `Examen blanc — ${chapter.lesson_name || "chapitre"}`,
    body: `
      <div class="ct-testcfg">
        <p class="ct-note">${list.length} exercice(s) seront servis comme un vrai test. Définissez l'échelle de notation et la limite de temps — un compte à rebours démarre au lancement, et une remarque de progression basée sur les attentes de la prof est générée à la fin.</p>
        <div class="ct-testcfg-grid">
          <label class="ws-field"><span class="ws-field-label">Notation (/x)</span>
            <input type="number" data-notation min="1" max="100" step="0.5" value="20"></label>
          <label class="ws-field"><span class="ws-field-label">Durée max (minutes, vide = aucune)</span>
            <input type="number" data-duration min="1" max="600" placeholder="ex. 60"></label>
        </div>
        <label class="ws-field ws-field-check" style="margin-top:10px"><input type="checkbox" data-test-keyboard checked>
          <span><strong>Questions à saisie clavier</strong> — décochez pour ne servir que les activités à correction instantanée (réponses, indices et justifications pré-calculés, aucune latence).</span></label>
      </div>`,
    foot: `
      <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
      <button class="ws-btn ws-btn-primary" type="button" data-start>Lancer le test</button>`,
    onMount(m) {
      m.el.querySelector("[data-start]").addEventListener("click", async (event) => {
        const notation = Math.max(1, Number(m.el.querySelector("[data-notation]").value) || 20);
        const durRaw = m.el.querySelector("[data-duration]").value;
        const maxMinutes = durRaw ? Math.max(1, Number(durRaw)) : null;
        const keyboardInput = m.el.querySelector("[data-test-keyboard]")?.checked !== false;
        const startButton = event.currentTarget;
        startButton.disabled = true;
        startButton.textContent = "Préparation…";
        const start = async () => {
          const result = await api.apiLearning("session-start", {
            lesson_id: chapter.lesson_id,
            activity_type: "test",
            method: "mock_exam",
            notation,
            max_minutes: maxMinutes,
            keyboard_input: keyboardInput,
          });
          if (!m.el.isConnected) return;
          if (result.requires_choice) {
            const existing = result.session;
            m.el.querySelector(".ws-modal-body").innerHTML = `<p class="ct-note">Une session d’examen ${existing.status === "awaiting_save" ? "terminée sans décision" : "non terminée"} existe déjà.</p>`;
            m.el.querySelector(".ws-modal-foot").innerHTML = `
              <button class="ws-btn ws-btn-ghost" type="button" data-cancel>Annuler</button>
              <button class="ws-btn ws-btn-ghost" type="button" data-discard>Supprimer et recommencer</button>
              <button class="ws-btn ws-btn-primary" type="button" data-resume>Reprendre</button>`;
            m.el.querySelector("[data-cancel]").addEventListener("click", m.close);
            m.el.querySelector("[data-discard]").addEventListener("click", async (buttonEvent) => {
              const discardButton = buttonEvent.currentTarget;
              discardButton.disabled = true;
              try {
                await api.apiLearning("session-discard", { session_id: existing.id });
                await start();
              } catch (error) {
                api.toast?.(error.message);
                discardButton.disabled = false;
              }
            });
            m.el.querySelector("[data-resume]").addEventListener("click", async (buttonEvent) => {
              const resumeButton = buttonEvent.currentTarget;
              resumeButton.disabled = true;
              try {
                const resumed = await api.apiLearning("session-resume", { session_id: existing.id });
                m.close();
                launch(resumed, notation, maxMinutes);
              } catch (error) {
                api.toast?.(error.message);
                resumeButton.disabled = false;
              }
            });
            return;
          }
          m.close();
          launch(result.session, notation, maxMinutes);
        };
        try {
          await start();
        } catch (error) {
          api.toast?.(error.message);
          if (m.el.isConnected) {
            startButton.disabled = false;
            startButton.textContent = "Lancer le test";
          }
        }
      });
    },
  });
}

// ---------- Ask AI about the course ----------
export function openAskAI(chapter) {
  const preferenceKey = "lumaris.ai.chat.preferences.v1";
  const defaultPreferences = { style: "balanced", detail: "balanced", language: "auto", presentation: "structured", customInstructions: "" };
  const modal = openModal({
    title: `Poser une question — ${chapter.lesson_name || "chapitre"}`,
    wide: true,
    body: `
      <div class="ct-ask">
        <div class="ct-ask-controls">
          <label><span>Modèle</span><select data-model><option value="">Plan IA configuré · Assistant</option></select></label>
          <div class="ct-ask-quota" data-quota role="status">Sélectionne un modèle pour voir ses quotas.</div>
          <button class="ct-ask-preferences-toggle" type="button" data-preferences-toggle aria-expanded="false">Personnaliser les réponses</button>
        <a class="ct-ask-luma-link" href="${window.__ACCOUNT_BASE_PATH__ || ""}/pages/luma">Parler à Luma <span aria-hidden="true">↗</span></a>
        </div>
        <section class="ct-ask-preferences" data-preferences hidden aria-label="Préférences de réponse">
          <label><span>Approche</span><select data-pref="style"><option value="balanced">Adaptée à la question</option><option value="tutor">Pédagogique</option><option value="step_by_step">Pas à pas</option><option value="concise">Synthétique</option><option value="rigorous">Rigoureuse</option></select></label>
          <label><span>Niveau de détail</span><select data-pref="detail"><option value="balanced">Équilibré</option><option value="short">Court</option><option value="detailed">Développé</option></select></label>
          <label><span>Langue</span><select data-pref="language"><option value="auto">Suivre mon message</option><option value="fr">Français</option><option value="en">English</option></select></label>
          <label><span>Présentation</span><select data-pref="presentation"><option value="structured">Structurée, format Lumaris</option><option value="simple">Épurée</option></select></label>
          <label class="ct-ask-instructions"><span>Consignes personnelles</span><textarea data-pref="customInstructions" rows="2" maxlength="1600" placeholder="Ex. explique les notions avant les calculs."></textarea></label>
          <span class="ct-ask-preferences-note">Enregistrées sur cet appareil avec les préférences du chat IA.</span>
        </section>
        <div class="ct-ask-log" data-log>
          <p class="ct-note">Pose une question sur le cours. L’IA prend le chapitre comme contexte pour répondre.</p>
        </div>
        <div class="ct-ask-input">
          <input type="text" data-q placeholder="ex. Explique la différence entre mitose et méiose…" autocomplete="off">
          <button class="ws-btn ws-btn-primary" type="button" data-send>Demander</button>
        </div>
      </div>`,
    foot: `<button class="ws-btn ws-btn-ghost" type="button" data-close>Fermer</button>`,
    onMount(m) {
      const logEl = m.el.querySelector("[data-log]");
      const input = m.el.querySelector("[data-q]");
      const send = m.el.querySelector("[data-send]");
      const modelSelect = m.el.querySelector("[data-model]");
      const quota = m.el.querySelector("[data-quota]");
      const preferencePanel = m.el.querySelector("[data-preferences]");
      const preferenceToggle = m.el.querySelector("[data-preferences-toggle]");
      let availableModels = [];
      let preferences = { ...defaultPreferences };
      try {
        const saved = JSON.parse(localStorage.getItem(preferenceKey) || "{}");
        for (const key of Object.keys(defaultPreferences)) {
          if (typeof saved?.[key] === "string") preferences[key] = saved[key];
        }
      } catch { /* use the defaults */ }
      const prefFields = [...m.el.querySelectorAll("[data-pref]")];
      for (const field of prefFields) field.value = preferences[field.dataset.pref] || defaultPreferences[field.dataset.pref];
      const savePreferences = () => {
        preferences = Object.fromEntries(prefFields.map((field) => [field.dataset.pref, field.value]));
        preferences.customInstructions = preferences.customInstructions.slice(0, 1600);
        try { localStorage.setItem(preferenceKey, JSON.stringify(preferences)); } catch { /* local storage can be disabled */ }
      };
      for (const field of prefFields) {
        field.addEventListener("input", savePreferences);
        field.addEventListener("change", savePreferences);
      }
      preferenceToggle?.addEventListener("click", () => {
        const opening = preferencePanel?.hidden ?? true;
        if (preferencePanel) preferencePanel.hidden = !opening;
        preferenceToggle.setAttribute("aria-expanded", String(opening));
      });
      const updateQuota = () => {
        const selected = availableModels.find((item) => item.id === modelSelect.value);
        if (!selected) {
          quota.textContent = "Le plan IA configuré pour l’assistant sera utilisé.";
          return;
        }
        showQuota(quota, selected.provider, selected);
      };
      modelSelect.addEventListener("change", updateQuota);
      authedFetch("/api/ai/categories", { headers: { Accept: "application/json" } }).then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        const data = payload?.resp ?? payload;
        const categories = data?.categorizedModels && typeof data.categorizedModels === "object"
          ? Object.entries(data.categorizedModels)
              .filter(([category, items]) => category !== "pictures" && Array.isArray(items) && items.length)
          : [];
        if (!response.ok || !categories.length) throw new Error("catalogue unavailable");
        availableModels = categories.flatMap(([, items]) => items);
        const categoryLabels = { basic: "Standard", reasonning: "Raisonnement", reasoning: "Raisonnement", search_web: "Recherche web", "search-web": "Recherche web", notes_remarks: "Notes" };
        for (const [category, items] of categories) {
          const group = document.createElement("optgroup");
          group.label = categoryLabels[category] || category;
          for (const item of items) group.append(new Option(`${item.brand} · ${item.name}`, item.id));
          modelSelect.append(group);
        }
        modelSelect.disabled = availableModels.length === 0;
        updateQuota();
      }).catch(() => {
        modelSelect.disabled = true;
        quota.textContent = "Catalogue indisponible. Le plan IA configuré sera utilisé.";
      });
      logEl.addEventListener("click", (event) => {
        const button = event.target.closest?.("[data-copy-ask]");
        if (!button) return;
        let text = "";
        try { text = decodeURIComponent(button.dataset.copyAsk || ""); } catch { text = ""; }
        copyAiText(text).then((copied) => {
          button.innerHTML = copied ? "✓ Copié" : "Copie impossible";
          window.setTimeout(() => { if (button.isConnected) button.innerHTML = "⧉ Copier la réponse"; }, 1400);
        });
      });
      const ask = async () => {
        const q = input.value.trim();
        if (!q) return;
        input.value = "";
        send.disabled = true;
        logEl.insertAdjacentHTML("beforeend", `<div class="ct-msg ct-msg-user">${esc(q)}</div>`);
        const pending = document.createElement("div");
        pending.className = "ct-msg ct-msg-ai ct-msg-loading";
        pending.textContent = "Réflexion…";
        logEl.appendChild(pending);
        logEl.scrollTop = logEl.scrollHeight;
        try {
          const r = await api.apiLearning("ask", {
            lesson_id: chapter.lesson_id,
            question: q,
            model: modelSelect.value || undefined,
            preferences,
          });
          pending.classList.remove("ct-msg-loading");
          const answer = String(r.answer || "Pas de réponse.");
          pending.innerHTML = `<div class="ct-ask-answer">${renderAiMarkup(answer)}</div><button class="ct-ask-copy" type="button" data-copy-ask="${encodeURIComponent(answer)}">⧉ Copier la réponse</button>`;
        } catch (e) {
          pending.textContent = `Erreur : ${e.message}`;
        }
        send.disabled = false;
        logEl.scrollTop = logEl.scrollHeight;
        input.focus();
      };
      send.addEventListener("click", ask);
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") ask(); });
    },
  });
  return modal;
}

// ---------- exam (contrôle) planner ----------
// Builds a succession of dated tasks before tests_date — each linked to a
// chapter action and a learning method, all editable before creation.
export const EXAM_PHASES = [
  { key: "announce", title: "Identifier le programme et les attentes", offset: -7, action: "ask", desc: "Repérer le programme du contrôle et noter les attentes de la prof : format, durée, points forts." },
  { key: "diagnose", title: "Tester les connaissances et travailler les lacunes", offset: -5, action: "activities", desc: "Faire un test blanc pour identifier les points faibles, puis travailler les lacunes." },
  { key: "deepen", title: "Approfondir les notions difficiles et exercices", offset: -3, action: "course", desc: "Reprendre les notions difficiles à fond et enchaîner les exercices ciblés." },
  { key: "eve", title: "Dernière vérification et revoir les erreurs", offset: -1, action: "review", desc: "Refaire les exercices ratés et vérifier les définitions et méthodes clés." },
  { key: "day", title: "Rappel léger des points essentiels", offset: 0, action: "flashcards", desc: "Révision courte le jour J — les points essentiels, pas de marathon." },
];

export function examDatePlus(iso, days) {
  const d = iso ? new Date(`${iso}T12:00:00`) : new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function examRowHTML(p, methods, actions, i, count) {
  return `
    <div class="ct-exam-row" data-row data-offset="${p.offset ?? ""}">
      <div class="ct-exam-row-main">
        <input type="text" class="ct-exam-title" value="${esc(p.title)}" placeholder="Titre de l'étape">
        ${lumarisDateField({ id: "", value: p.date, mode: "date", inputClass: "ct-exam-date" })}
      </div>
      <input type="text" class="ct-exam-desc" value="${esc(p.desc)}" placeholder="Détails pour la tâche (optionnel)">
      <div class="ct-exam-row-meta">
        <select class="ct-exam-action" title="Action chapitre liée">
          <option value="">Action —</option>
          ${actions.map((a) => `<option value="${esc(a.value)}" ${a.value === p.action ? "selected" : ""}>${esc(a.label)}</option>`).join("")}
        </select>
        <select class="ct-exam-method" title="Méthode">
          <option value="">Méthode —</option>
          ${methods.map((m) => `<option value="${esc(m.method_id)}" ${String(m.method_id) === String(p.method) ? "selected" : ""}>${esc(m.name || `#${m.method_id}`)}</option>`).join("")}
        </select>
        <button class="ws-icon-btn ct-exam-move" type="button" data-row-move="-1" aria-label="Déplacer l’étape vers le haut" title="Déplacer vers le haut" ${i === 0 ? "disabled" : ""}>↑</button>
        <button class="ws-icon-btn ct-exam-move" type="button" data-row-move="1" aria-label="Déplacer l’étape vers le bas" title="Déplacer vers le bas" ${i === count - 1 ? "disabled" : ""}>↓</button>
        <button class="ws-icon-btn" type="button" data-row-del title="Retirer l'étape">${uiIcon("x", 13)}</button>
      </div>
    </div>`;
}

export function examPlanDefaults(examDate, chapterName = "") {
  const base = examDate || examDatePlus(new Date().toISOString().slice(0, 10), 7);
  return EXAM_PHASES.map((p) => ({
    title: chapterName ? `${p.title} — ${chapterName}` : p.title,
    desc: p.desc,
    date: examDatePlus(examDate || base, p.offset),
    action: p.action,
    method: "",
    offset: p.offset,
  }));
}

export function examPlanListHTML(rows) {
  const methods = api.getMethods?.() || [];
  const actions = api.linkedActions || [];
  return rows.map((r, i) => examRowHTML(r, methods, actions, i, rows.length)).join("");
}

export function collectExamPlanRows(rowsEl) {
  return [...rowsEl.querySelectorAll("[data-row]")].map((row) => ({
    title: row.querySelector(".ct-exam-title").value.trim(),
    date: row.querySelector(".ct-exam-date").value,
    desc: row.querySelector(".ct-exam-desc").value.trim(),
    action: row.querySelector(".ct-exam-action").value,
    method: row.querySelector(".ct-exam-method").value,
  })).filter((r) => r.title);
}

export async function createExamPlanTasks(items, chapter, examDate) {
  let created = 0;
  for (const it of items) {
    const remindDate = it.date ? new Date(`${it.date}T17:00:00`) : null;
    const ad = { exam_plan: chapter?.lesson_id || null, exam_date: examDate, reminder_mode: "day_before" };
    await api.apiTasks("create", {
      table: "tasks",
      fields: {
        title: it.title,
        text_body: it.desc || "",
        remind: 1,
        remind_date: remindDate && !isNaN(remindDate) ? remindDate.toISOString() : "",
        frequency: "",
        linked_action: it.action || null,
        methods_id: it.method || null,
        chapter_id: chapter?.lesson_id ?? null,
        subject_id: chapter?.subject_id ?? null,
        additional_data: JSON.stringify(ad),
      },
    });
    created++;
  }
  return created;
}

// ---------- exam templates ----------
// subjects.exam_templates : JSON array [{name, items:[{title,desc,offset,action,method}]}]
// offset = jours relatifs à la date de l'évaluation (négatif = avant).
// Le template « basique » est commun à toutes les matières : workspace_prefs
// setting "exam_template_basic" (éditable dans les settings Lumaris).
export const EXAM_TEMPLATE_BASIC_KEY = "exam_template_basic";

export function parseExamTemplates(raw) {
  let parsed = raw;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed); } catch { return []; }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((t) => t && typeof t === "object")
    .map((t) => ({
      name: String(t.name || "Template"),
      items: (Array.isArray(t.items) ? t.items : [])
        .filter((it) => it && typeof it === "object" && String(it.title || "").trim())
        .map((it) => ({
          title: String(it.title || ""),
          desc: String(it.desc || ""),
          offset: Number(it.offset) || 0,
          action: String(it.action || ""),
          method: String(it.method || ""),
        })),
    }));
}

// Rows prêtes pour examPlanListHTML : offset conservé pour le recalcul des dates.
export function examTemplateRows(template, examDate) {
  const items = Array.isArray(template?.items) ? template.items : [];
  const base = examDate || new Date().toISOString().slice(0, 10);
  return items.map((it) => ({
    title: String(it.title || ""),
    desc: String(it.desc || ""),
    date: examDatePlus(base, Number(it.offset) || 0),
    action: String(it.action || ""),
    method: String(it.method || ""),
    offset: Number(it.offset) || 0,
  })).filter((r) => r.title);
}

export function openExamPlan(chapter) {
  const examIso = chapter.tests_date ? String(chapter.tests_date).slice(0, 10) : "";
  const defaultDate = examIso || examDatePlus(new Date().toISOString().slice(0, 10), 7);
  const rows = examPlanDefaults(defaultDate, chapter.lesson_name || "chapitre");
  const listHtml = examPlanListHTML(rows);

  openModal({
    title: `Planifier le contrôle — ${chapter.lesson_name || "chapitre"}`,
    wide: true,
    body: `
      <div class="ct-exam">
        <p class="ct-note">Le plan crée une succession de tâches datées avant le contrôle. Chaque étape est liée à une action du chapitre et à une méthode — vous pouvez tout modifier avant de créer.</p>
        <div class="ct-exam-head">
          <label class="ws-field"><span class="ws-field-label">Date du contrôle</span>
            ${lumarisDateField({ id: "ct_exam_date", value: defaultDate, mode: "date", attrs: "data-exam-date" })}</label>
          <button class="ws-btn ws-btn-ghost" type="button" data-add-row>+ Ajouter une étape</button>
        </div>
        <div class="ct-exam-list" data-rows>${listHtml}</div>
      </div>`,
    foot: `
      <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
      <button class="ws-btn ws-btn-primary" type="button" data-create>Créer les tâches</button>`,
    onMount(m) {
      const rowsEl = m.el.querySelector("[data-rows]");
      const examInput = m.el.querySelector("[data-exam-date]");

      // Recompute all default phase dates when the exam date changes.
      examInput.addEventListener("change", () => {
        const iso = examInput.value;
        if (!iso) return;
        rowsEl.querySelectorAll("[data-row]").forEach((row) => {
          const raw = row.dataset.offset;
          const off = raw === "" || raw == null ? undefined : Number(raw);
          if (off !== undefined && !Number.isNaN(off)) {
            const d = row.querySelector(".ct-exam-date");
            if (d && !d.dataset.touched) d.value = examDatePlus(iso, off);
          }
        });
        refreshDatePickerLabels(m.el);
      });
      rowsEl.addEventListener("input", (e) => {
        if (e.target.classList.contains("ct-exam-date")) e.target.dataset.touched = "1";
      });
      const syncMoveButtons = () => {
        rowsEl.querySelectorAll("[data-row]").forEach((row, i, allRows) => {
          row.querySelector('[data-row-move="-1"]').disabled = i === 0;
          row.querySelector('[data-row-move="1"]').disabled = i === allRows.length - 1;
        });
      };
      rowsEl.addEventListener("click", (e) => {
        const del = e.target.closest("[data-row-del]");
        if (del) {
          del.closest("[data-row]")?.remove();
        } else {
          const move = e.target.closest("[data-row-move]");
          const row = move?.closest("[data-row]");
          if (!row) return;
          if (Number(move.dataset.rowMove) < 0 && row.previousElementSibling) rowsEl.insertBefore(row, row.previousElementSibling);
          if (Number(move.dataset.rowMove) > 0 && row.nextElementSibling) rowsEl.insertBefore(row.nextElementSibling, row);
        }
        syncMoveButtons();
      });
      m.el.querySelector("[data-add-row]").addEventListener("click", () => {
        rowsEl.insertAdjacentHTML("beforeend", examPlanListHTML([{ title: "", desc: "", date: examInput.value || defaultDate, action: "", method: "" }]));
        syncMoveButtons();
      });

      m.el.querySelector("[data-create]").addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        const examDate = examInput.value || defaultDate;
        const items = collectExamPlanRows(rowsEl);
        if (!items.length) { api.toast?.("Aucune étape — renseignez au moins un titre"); return; }
        btn.disabled = true; btn.textContent = "Création…";
        try {
          if (examDate && examDate !== examIso) {
            await updateChapter(chapter.lesson_id, { tests_date: examDate });
          }
          const created = await createExamPlanTasks(items, chapter, examDate);
          api.toast?.(`${created} tâche${created > 1 ? "s" : ""} de préparation créée${created > 1 ? "s" : ""}`);
          m.close();
          await api.reload?.();
        } catch (err) {
          api.toast?.(err.message);
          btn.disabled = false; btn.textContent = "Créer les tâches";
        }
      });
    },
  });
}

// ---------- Évaluations à venir (chapters.evaluations — JSON array) ----------
// Chaque éval : {id, date: "YYYY-MM-DD", title, coefficient, notes}.
// La date la plus proche alimente automatiquement chapters.tests_date.

function evalsOf(chapter) {
  const p = parseJSONField(chapter?.evaluations, []);
  return (Array.isArray(p) ? p : []).filter((e) => e && e.date);
}

function evalRowHTML(e) {
  return `
    <div class="ct-eval-row" data-row>
      ${lumarisDateField({ id: "", value: e.date || "", mode: "date", inputClass: "ct-eval-date" })}
      <input type="text" class="ct-eval-title" value="${esc(e.title || "")}" placeholder="Titre (ex. Contrôle 1, Oral…)">
      <input type="text" class="ct-eval-coef" value="${esc(e.coefficient || "")}" placeholder="Coef." title="Coefficient">
      <input type="text" class="ct-eval-notes" value="${esc(e.notes || "")}" placeholder="Notes (sujet, attentes…)">
      <button class="ws-icon-btn" type="button" data-row-del title="Supprimer l'évaluation">${uiIcon("x", 13)}</button>
    </div>`;
}

export function openChapterEvaluations(chapter) {
  const evals = evalsOf(chapter).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  openModal({
    title: `Évaluations à venir — ${chapter.lesson_name || "chapitre"}`,
    wide: true,
    body: `
      <div class="ct-evals">
        <p class="ct-note">Toutes les épreuves planifiées pour ce chapitre. La plus proche alimente « Prochain test » automatiquement.</p>
        <div class="ct-eval-list" data-rows>${evals.map(evalRowHTML).join("")}</div>
        <button class="ws-btn ws-btn-ghost" type="button" data-add-row>+ Ajouter une évaluation</button>
      </div>`,
    foot: `
      <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
      <button class="ws-btn ws-btn-primary" type="button" data-save>Enregistrer</button>`,
    onMount(m) {
      const rowsEl = m.el.querySelector("[data-rows]");
      m.el.querySelector("[data-add-row]").addEventListener("click", () => {
        rowsEl.insertAdjacentHTML("beforeend", evalRowHTML({}));
        refreshDatePickerLabels(m.el);
      });
      rowsEl.addEventListener("click", (e) => {
        const del = e.target.closest("[data-row-del]");
        if (del) del.closest("[data-row]")?.remove();
      });
      m.el.querySelector("[data-save]").addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        const list = [...rowsEl.querySelectorAll("[data-row]")].map((row) => ({
          id: Date.now() + Math.floor(Math.random() * 1000),
          date: row.querySelector(".ct-eval-date").value,
          title: row.querySelector(".ct-eval-title").value.trim(),
          coefficient: row.querySelector(".ct-eval-coef").value.trim(),
          notes: row.querySelector(".ct-eval-notes").value.trim(),
        })).filter((ev) => ev.date);
        list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
        const today = new Date().toISOString().slice(0, 10);
        const next = list.find((ev) => ev.date >= today)?.date || "";
        btn.disabled = true; btn.textContent = "Enregistrement…";
        try {
          await updateChapter(chapter.lesson_id, { evaluations: JSON.stringify(list), tests_date: next });
          api.toast?.("Évaluations enregistrées");
          m.close();
        } catch (err) {
          api.toast?.(err.message);
          btn.disabled = false; btn.textContent = "Enregistrer";
        }
      });
    },
  });
}
