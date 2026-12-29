import { providerNames, loadCatalog, loadProviderDirectory, showQuota } from "/lib/ai-models.js";
// LumaQuiz — création d'un quiz en direct depuis la page d'une matière.
// POST /api/quiz/create sur main-client-worker → questions générées par IA,
// code 6 chiffres + clé de partie. L'hôte ouvre ensuite la page /host du
// worker lumaquiz-client-worker du compte ; les joueurs passent par
// https://lumaris.fr.eu.org/lumaquiz (pseudo + code).

import { authedFetch } from "/lib/auth.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const FORMAT_OPTIONS = [
  ["choice", "Choix unique"],
  ["multi", "Choix multiples"],
  ["truefalse", "Vrai / faux"],
  ["written", "Réponse rédigée (IA)"],
];

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function apiQuizCreate(payload) {
  const res = await authedFetch("/api/quiz/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  const resp = data?.resp ?? data;
  if (!res.ok || resp?.error) throw new Error(resp?.error || `HTTP ${res.status}`);
  return resp;
}

function lumaquizWorkerBase() {
  const fromPath = (window.__ACCOUNT_BASE_PATH__ || "").split("/")[2] || "";
  const username = sessionStorage.getItem("username") || fromPath;
  return `https://lumaquiz-client-worker.${encodeURIComponent(username)}-cloudflare-account.workers.dev`;
}

export function openLumaQuizModal({ subject, chapters = [], chapter = null }) {
  const root = document.getElementById("modalRoot");
  if (!root) return;
  root.hidden = false;

  const usableChapters = chapters.filter((c) =>
    String(c.raw_lessons || c.body || c.raw_recorded_lessons || "").trim()
  );
  const fixedScope = chapter
    ? `chapter:${chapter.lesson_id}`
    : "subject";
  const close = () => { root.hidden = true; root.innerHTML = ""; };

  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ws-modal-form" role="dialog" aria-modal="true" aria-label="Créer un LumaQuiz">
        <div class="ws-modal-head">
          <h2>LumaQuiz — ${esc(subject.subject_name || "matière")}</h2>
          <button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button>
        </div>
        <div class="ws-modal-body">
          ${chapter ? "" : `<div class="ws-field"><span class="ws-field-label">Portée</span>
            <select id="lqScope">
              <option value="subject">Toute la matière</option>
              ${usableChapters.map((c) => `<option value="chapter:${c.lesson_id}">${esc(c.lesson_name || `Chapitre ${c.lesson_id}`)}</option>`).join("")}
            </select>
          </div>`}
          <div class="ws-field-row">
            <label class="ws-field"><span class="ws-field-label">Questions</span>
              <input id="lqCount" type="number" min="3" max="30" value="10"></label>
            <label class="ws-field"><span class="ws-field-label">Difficulté (1-5)</span>
              <input id="lqDifficulty" type="number" min="1" max="5" value="3"></label>
            <label class="ws-field"><span class="ws-field-label">Temps / question (s)</span>
              <input id="lqTime" type="number" min="5" max="120" value="20"></label>
          </div>
          <div class="ws-field"><span class="ws-field-label">Types de questions</span>
            <div class="ws-field-checks" id="lqFormats">
              ${FORMAT_OPTIONS.map(([v, label]) => `
                <label class="ws-field-check"><input type="checkbox" value="${v}" checked> ${label}</label>`).join("")}
            </div>
          </div>
          <section class="lq-commentary" aria-labelledby="lqReportTitle">
            <div class="lq-commentary-head">
              <div><h3 id="lqReportTitle">Bilan individuel de fin</h3>
                <p class="ws-tools-hint">L’IA repère les notions à revoir à partir des réponses de chaque joueur. À la fin, tu pourras choisir qui le reçoit dans l’écran de contrôle.</p></div>
              <label class="lq-commentary-enable"><input id="lqReportEnabled" type="checkbox"> Activer</label>
            </div>
          </section>
          <section class="lq-commentary" aria-labelledby="lqCommentaryTitle">
            <div class="lq-commentary-head">
              <div><h3 id="lqCommentaryTitle">Commentaires de Luma</h3>
                <p class="ws-tools-hint">Choisis où, quand et avec quel ton Luma intervient.</p></div>
              <label class="lq-commentary-enable"><input id="lqCommentsEnabled" type="checkbox" checked> Activer</label>
            </div>
            <div class="lq-commentary-options" id="lqCommentaryOptions">
              <div class="ws-field"><span class="ws-field-label">Écrans</span>
                <div class="ws-field-checks">
                  <label class="ws-field-check"><input id="lqCommentsPlayers" type="checkbox" checked> Joueurs</label>
                  <label class="ws-field-check"><input id="lqCommentsHost" type="checkbox"> Contrôle de la partie</label>
                </div>
              </div>
              <label class="ws-field"><span class="ws-field-label">Ton</span>
                <select id="lqCommentStyle">
                  <option value="normal">Normal et encourageant</option>
                  <option value="funny" selected>Drôle</option>
                  <option value="teasing">Taquin, sans méchanceté</option>
                </select>
              </label>
              <div class="ws-field lq-commentary-moments"><span class="ws-field-label">Moments</span>
                <div class="ws-field-checks">
                  <label class="ws-field-check"><input id="lqCommentsAfterQuestion" type="checkbox"> Après chaque question</label>
                  <label class="ws-field-check"><input id="lqCommentsFinal" type="checkbox" checked> Au classement final</label>
                </div>
              </div>
            </div>
          </section>
          <div class="ws-field" id="lqGraderWrap"><span class="ws-field-label" id="lqGraderLabel">IA de correction</span>
            <select id="lqGrader" aria-label="Fournisseur du correcteur">
              <option value="">Chargement des fournisseurs…</option>
            </select>
            <select id="lqGraderModel" data-lum-select="native" aria-label="Modèle de correction"></select>
            <div class="model-quota" role="status"></div>
          </div>
          <p class="ws-tools-hint">L'IA génère les questions depuis le contenu du cours. Le quiz est conservé pendant 6 h. Les joueurs rejoignent via <b>lumaris.fr.eu.org/lumaquiz</b> avec ton code à 6 chiffres. Garde le lien de l’hôte pour toi.</p>
          <p class="ws-tools-hint" id="lqError" style="color:var(--danger,#e5484d)"></p>
        </div>
        <div class="ws-modal-foot">
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
          <button class="ws-btn ws-btn-primary" type="button" id="lqCreate">Générer le quiz</button>
        </div>
      </div>
    </div>`;

  root.querySelectorAll("[data-close]").forEach(button => button.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.classList.contains("ws-modal-backdrop")) close();
  });

  const formatsEl = root.querySelector("#lqFormats");
  const graderWrap = root.querySelector("#lqGraderWrap");
  const provider = graderWrap.querySelector("#lqGrader");
  const model = graderWrap.querySelector("#lqGraderModel");
  const quota = graderWrap.querySelector(".model-quota");
  const reportEnabled = root.querySelector("#lqReportEnabled");
  const graderLabel = root.querySelector("#lqGraderLabel");
  let generation = 0;
  const syncGrader = async () => {
    const written = formatsEl.querySelector('input[value="written"]')?.checked;
    const needed = written || reportEnabled.checked;
    graderWrap.style.display = needed ? "" : "none";
    graderLabel.textContent = written && reportEnabled.checked ? "IA de correction et de bilan" : written ? "Correcteur IA (réponses rédigées)" : "IA du bilan individuel";
    if (!needed || model.dataset.provider === provider.value) return;
    const ticket = ++generation;
    model.dataset.provider = provider.value;
    model.disabled = true;
    model.replaceChildren(new Option("Chargement…", ""));
    showQuota(quota);
    const models = await loadCatalog(provider.value).catch(() => []);
    if (ticket !== generation) return;
    if (!models.length) {
      model.replaceChildren(new Option("Catalogue indisponible", ""));
      quota.textContent = "Vérifie la clé dans les réglages ou change de fournisseur.";
      delete model.dataset.provider;
      return;
    }
    model.replaceChildren(...models.map(m => new Option(m.label || m.id, m.id)));
    model.disabled = false;
    model.onchange = () => showQuota(quota, provider.value, models.find(m => m.id === model.value));
    model.onchange();
  };
  provider.addEventListener("change", syncGrader);
  formatsEl.addEventListener("change", syncGrader);
  reportEnabled.addEventListener("change", syncGrader);
  loadProviderDirectory().then(directory => {
    const active = directory.filter(item => item.enabled);
    provider.replaceChildren(...active.map(item => new Option(item.name || item.provider_id, item.provider_id)));
    if (!active.length) throw new Error("Aucun fournisseur actif");
    provider.value = active.find(item => item.provider_id === "gemini")?.provider_id || active[0].provider_id;
    delete model.dataset.provider;
    syncGrader();
  }).catch(() => {
    provider.replaceChildren(...Object.entries(providerNames).map(([id, name]) => new Option(name, id)));
    provider.value = "gemini";
    delete model.dataset.provider;
    syncGrader();
  });

  const commentsEnabled = root.querySelector("#lqCommentsEnabled");
  const commentaryOptions = root.querySelector("#lqCommentaryOptions");
  const syncCommentary = () => {
    commentaryOptions.querySelectorAll("input, select").forEach((input) => { input.disabled = !commentsEnabled.checked; });
    commentaryOptions.setAttribute("aria-disabled", String(!commentsEnabled.checked));
  };
  commentsEnabled.addEventListener("change", syncCommentary);
  syncCommentary();

  const showResult = (quiz) => {
    const hostUrl = `${lumaquizWorkerBase()}/host?code=${encodeURIComponent(quiz.code)}#key=${encodeURIComponent(quiz.fetch_key)}`;
    const joinUrl = `https://lumaris.fr.eu.org/lumaquiz?code=${encodeURIComponent(quiz.code)}`;
    const directUrl = `${lumaquizWorkerBase()}/?code=${encodeURIComponent(quiz.code)}`;
    root.querySelector(".ws-modal-body").innerHTML = `
      <div class="lq-result">
        <p class="ws-tools-hint" style="text-align:center">Quiz « ${esc(quiz.title)} » prêt — ${quiz.questions_count} questions (${(quiz.formats || []).join(", ")}).</p>
        <div class="lq-code">${esc(quiz.code)}</div>
        <p class="ws-tools-hint" style="text-align:center">Partage l’invitation aux joueurs — le lien ouvre directement l’app Lumaris si elle est installée, sinon le site. Tu peux aussi jouer : ouvre l’invitation dans un autre onglet, même si tu gardes l’écran de contrôle ouvert.</p>
        <div class="ws-tools" style="justify-content:center;flex-wrap:wrap">
          <a class="ws-btn ws-btn-primary" href="${esc(hostUrl)}" target="_blank" rel="noopener">${uiIcon("external", 13)} Ouvrir le contrôle</a>
          <button class="ws-btn ws-btn-primary" type="button" id="lqShare">Partager l'invitation</button>
          <a class="ws-btn ws-btn-ghost" href="${esc(joinUrl)}" target="_blank" rel="noopener">Participer comme joueur</a>
          <button class="ws-btn ws-btn-ghost" type="button" id="lqCopy">Copier le lien</button>
        </div>
        <details style="margin-top:10px;text-align:center">
          <summary class="ws-tools-hint" style="cursor:pointer">Options avancées</summary>
          <p class="ws-tools-hint" style="margin-top:6px"><a href="${esc(directUrl)}" target="_blank" rel="noopener">Lien direct de secours</a></p>
        </details>
        <p class="ws-tools-hint" style="text-align:center">Le code et les questions expirent après ${Math.round((quiz.ttl_seconds || 21600) / 3600)} h.</p>
      </div>`;
    root.querySelector("#lqCreate")?.remove();
    root.querySelector(".ws-modal-foot [data-close]").textContent = "Fermer";
    const copyLink = async (btn) => {
      try {
        await navigator.clipboard.writeText(joinUrl);
        if (btn) btn.textContent = "Lien copié ✓";
      } catch { /* clipboard indisponible */ }
    };
    root.querySelector("#lqShare")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      if (typeof navigator.share === "function") {
        try {
          await navigator.share({
            title: `Rejoindre LumaQuiz — ${quiz.title || "Quiz"}`,
            text: `Rejoins mon LumaQuiz « ${quiz.title || "Quiz"} » (code ${quiz.code}) :`,
            url: joinUrl,
          });
          return;
        } catch (err) {
          if (err?.name === "AbortError") return;
        }
      }
      await copyLink(btn);
    });
    root.querySelector("#lqCopy")?.addEventListener("click", async (e) => {
      await copyLink(e.currentTarget);
    });
  };

  root.querySelector("#lqCreate")?.addEventListener("click", async () => {
    const btn = root.querySelector("#lqCreate");
    const errEl = root.querySelector("#lqError");
    const scope = chapter ? fixedScope : root.querySelector("#lqScope").value;
    const formats = [...formatsEl.querySelectorAll("input:checked")].map((i) => i.value);
    errEl.textContent = "";
    if (!formats.length) { errEl.textContent = "Choisis au moins un type de question."; return; }
    btn.disabled = true;
    btn.textContent = "Génération en cours…";
    try {
      const payload = {
        count: Number(root.querySelector("#lqCount").value) || 10,
        difficulty: Number(root.querySelector("#lqDifficulty").value) || 3,
        time_per_question: Number(root.querySelector("#lqTime").value) || 20,
        formats,
        commentary: {
          enabled: commentsEnabled.checked,
          style: root.querySelector("#lqCommentStyle").value,
          screens: {
            players: root.querySelector("#lqCommentsPlayers").checked,
            host: root.querySelector("#lqCommentsHost").checked,
          },
          moments: {
            after_question: root.querySelector("#lqCommentsAfterQuestion").checked,
            final_ranking: root.querySelector("#lqCommentsFinal").checked,
          },
        },
      };
      if (scope.startsWith("chapter:")) {
        payload.scope = "chapter";
        payload.chapter_id = Number(scope.slice(8));
      } else {
        payload.scope = "subject";
        payload.subject_id = Number(subject.subject_id);
      }
      payload.knowledge_report = { enabled: reportEnabled.checked };
      if (formats.includes("written") || reportEnabled.checked) {
        if (!model.value) throw new Error("Choisis un modèle IA disponible pour la correction ou le bilan.");
        payload.grader_provider = provider.value;
        payload.grader_model = model.value;
      }
      const quiz = await apiQuizCreate(payload);
      showResult(quiz);
    } catch (e) {
      errEl.textContent = e?.message || "La génération a échoué.";
      btn.disabled = false;
      btn.textContent = "Générer le quiz";
    }
  });
}
