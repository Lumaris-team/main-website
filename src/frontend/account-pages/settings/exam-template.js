// Template d'évaluation basique — commun à toutes les matières.
// Stocké dans workspace_prefs sous la clé "exam_template_basic" :
//   value = [{ title, desc, offset, action, method }]   (offset = jours vs date d'éval)
// Sans valeur enregistrée, le plan par défaut à 5 phases est utilisé.

import { authedFetch } from "/lib/auth.js";
import { icon as uiIcon } from "/lib/ui-icons.js";
import { LINKED_ACTIONS } from "/lib/review-methods.mjs";

const SETTING_KEY = "exam_template_basic";

// Mêmes phases que EXAM_PHASES (workspace/chapter-tools.js) — tenant lieu de
// valeur par défaut quand aucun template n'est enregistré.
const DEFAULT_ITEMS = [
  { title: "Identifier le programme et les attentes", desc: "Repérer le programme du contrôle et noter les attentes de la prof : format, durée, points forts.", offset: -7, action: "ask", method: "" },
  { title: "Tester les connaissances et travailler les lacunes", desc: "Faire un test blanc pour identifier les points faibles, puis travailler les lacunes.", offset: -5, action: "activities", method: "" },
  { title: "Approfondir les notions difficiles et exercices", desc: "Reprendre les notions difficiles à fond et enchaîner les exercices ciblés.", offset: -3, action: "course", method: "" },
  { title: "Dernière vérification et revoir les erreurs", desc: "Refaire les exercices ratés et vérifier les définitions et méthodes clés.", offset: -1, action: "review", method: "" },
  { title: "Rappel léger des points essentiels", desc: "Révision courte le jour J — les points essentiels, pas de marathon.", offset: 0, action: "flashcards", method: "" },
];

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

async function api(path, options = {}) {
  const res = await authedFetch(path, options);
  const payload = await res.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

let methods = [];
let items = [];

async function load() {
  const [prefsResp, metaResp] = await Promise.all([
    api("/api/settings/workspace", { method: "GET" }),
    api("/api/tasks/meta", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
  ]);
  const methodRows = metaResp?.meta?.methods || metaResp?.methods;
  if (!Array.isArray(methodRows)) throw new Error("La liste des méthodes est indisponible.");
  methods = methodRows;
  const saved = prefsResp?.prefs?.[SETTING_KEY]?.value;
  items = Array.isArray(saved) ? saved : JSON.parse(JSON.stringify(DEFAULT_ITEMS));
}

function itemRow(it, i, count) {
  const row = el("div", "etpl-row");
  row.innerHTML = `
    <div class="etpl-main">
      <textarea rows="2" class="etpl-title" data-f="title" aria-label="Titre de l'étape" placeholder="Titre de l'étape"></textarea>
      <label class="etpl-offset"><span>Jour</span><input type="number" data-f="offset" step="1" value="0" title="Décalage en jours vs l'évaluation (ex. -7)"></label>
    </div>
    <textarea rows="2" class="etpl-desc" data-f="desc" aria-label="Détails pour la tâche (optionnel)" placeholder="Détails pour la tâche (optionnel)"></textarea>
    <div class="etpl-meta">
      <select data-f="action"><option value="">Action —</option></select>
      <select data-f="method"><option value="">Méthode —</option></select>
      <div class="etpl-order">
        <button type="button" class="etpl-move" data-move="-1" aria-label="Déplacer l’étape vers le haut" title="Déplacer vers le haut" ${i === 0 ? "disabled" : ""}>↑</button>
        <button type="button" class="etpl-move" data-move="1" aria-label="Déplacer l’étape vers le bas" title="Déplacer vers le bas" ${i === count - 1 ? "disabled" : ""}>↓</button>
      </div>
      <button type="button" class="etpl-del" title="Retirer l'étape">${uiIcon("x", 13)}</button>
    </div>`;
  row.querySelector('[data-f="title"]').value = it.title || "";
  row.querySelector('[data-f="desc"]').value = it.desc || "";
  row.querySelector('[data-f="offset"]').value = it.offset ?? 0;
  const act = row.querySelector('[data-f="action"]');
  act.innerHTML = `<option value="">Action —</option>` + LINKED_ACTIONS.map((a) => `<option value="${a.value}">${a.label}</option>`).join("");
  act.value = it.action || "";
  const mth = row.querySelector('[data-f="method"]');
  mth.innerHTML = `<option value="">Méthode —</option>` + methods.map((m) => `<option value="${m.method_id}">${m.name || `#${m.method_id}`}</option>`).join("");
  mth.value = it.method || "";
  return row;
}

function collectRows(rowsEl) {
  return [...rowsEl.querySelectorAll(".etpl-row")].map((row) => ({
    title: row.querySelector('[data-f="title"]').value.trim(),
    desc: row.querySelector('[data-f="desc"]').value.trim(),
    offset: Number(row.querySelector('[data-f="offset"]').value) || 0,
    action: row.querySelector('[data-f="action"]').value,
    method: row.querySelector('[data-f="method"]').value,
  })).filter((r) => r.title);
}

export async function initExamTemplate() {
  const root = document.getElementById("examTplRoot");
  if (!root) return;
  try {
    await load();
  } catch (e) {
    root.innerHTML = "";
    root.append(el("p", "state-msg", `Impossible de charger le template : ${e?.message || e}`));
    return;
  }

  const wrap = el("div", "etpl");
  const head = el("div", "etpl-head");
  head.innerHTML = `<span class="ws-field-label" style="font-weight:600">Étapes du plan par défaut</span>
    <button type="button" class="button secondary etpl-add">+ Ajouter une étape</button>`;
  const hint = el("p", "settings-theme-desc",
    "Ce template est proposé par défaut à la création d'une évaluation, pour toutes les matières. Chaque étape devient une tâche datée — « Jour » est le décalage en jours par rapport à la date de l'évaluation.");
  const list = el("div", "etpl-list");
  const foot = el("div", "etpl-foot");
  const saveBtn = el("button", "button primary", "Enregistrer");
  saveBtn.type = "button";
  const resetBtn = el("button", "button secondary", "Réinitialiser");
  resetBtn.type = "button";
  foot.append(saveBtn, resetBtn);
  wrap.append(head, hint, list, foot);
  root.innerHTML = "";
  root.append(wrap);

  const render = () => {
    list.innerHTML = "";
    items.forEach((it, i) => list.append(itemRow(it, i, items.length)));
  };
  render();

  const syncMoveButtons = () => {
    list.querySelectorAll(".etpl-row").forEach((row, i, rows) => {
      row.querySelector('[data-move="-1"]').disabled = i === 0;
      row.querySelector('[data-move="1"]').disabled = i === rows.length - 1;
    });
  };
  list.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    const row = button?.closest(".etpl-row");
    if (!row) return;
    if (button.classList.contains("etpl-del")) {
      row.remove();
    } else if (button.matches("[data-move]")) {
      const direction = Number(button.dataset.move);
      if (direction < 0 && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
      if (direction > 0 && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
    } else return;
    syncMoveButtons();
  });

  head.querySelector(".etpl-add").addEventListener("click", () => {
    const count = list.querySelectorAll(".etpl-row").length;
    list.append(itemRow({ title: "", desc: "", offset: -1, action: "", method: "" }, count, count + 1));
    syncMoveButtons();
    list.lastElementChild?.querySelector('[data-f="title"]')?.focus();
  });

  saveBtn.addEventListener("click", async () => {
    const collected = collectRows(list);
    if (!collected.length) { saveBtn.textContent = "Au moins une étape avec un titre"; setTimeout(() => { saveBtn.textContent = "Enregistrer"; }, 2000); return; }
    saveBtn.disabled = true;
    saveBtn.textContent = "Enregistrement…";
    try {
      await api("/api/settings/workspace", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setting: SETTING_KEY, value: collected }),
      });
      items = collected;
      saveBtn.textContent = "Enregistré";
    } catch (e) {
      saveBtn.textContent = `Échec : ${e?.message || e}`;
    }
    setTimeout(() => { saveBtn.disabled = false; saveBtn.textContent = "Enregistrer"; }, 1800);
  });

  resetBtn.addEventListener("click", async () => {
    resetBtn.disabled = true;
    try {
      await api("/api/settings/workspace", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setting: SETTING_KEY }),
      });
      items = JSON.parse(JSON.stringify(DEFAULT_ITEMS));
      render();
    } catch (e) {
      resetBtn.textContent = `Échec : ${e?.message || e}`;
      setTimeout(() => { resetBtn.textContent = "Réinitialiser"; }, 1800);
    }
    resetBtn.disabled = false;
  });
}
