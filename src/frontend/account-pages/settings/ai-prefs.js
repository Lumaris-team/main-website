import { providerNames, loadCatalog, loadProviderDirectory, showQuota } from "/lib/ai-models.js";
// Préférences IA — ordre des providers par contexte.
// Chaque contexte (lesson / revision / exercise / assistant) stocke un plan
// ordonné dans workspace_prefs « ai.<contexte> » :
//   { providers: [{ provider, model, use_search, halt_on_error, enabled }] }
// Les modèles viennent du catalogue live de la clé du compte
// (/api/settings/ai-models?provider=…) : aucune liste n'est codée en dur.

import { authedFetch } from "/lib/auth.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const CONTEXTS = [
  { key: "lesson", label: "Création de leçon", hint: "Plans de cours, sections, édition, définitions" },
  { key: "revision", label: "Révision", hint: "Flashcards, sessions learn, synthèses" },
  { key: "exercise", label: "Exercices & tests", hint: "Activités, examens blancs, sessions exercice" },
  { key: "assistant", label: "Assistant", hint: "Questions/réponses IA des chapitres et assistant de l'espace de travail" },
  { key: "luma", label: "Luma · assistant vocal", hint: "Ordre des modèles et recherche IA pour la conversation vocale" },
  { key: "luma_guard", label: "Luma · vérification des actions", hint: "Modèle indépendant qui contrôle chaque modification avant confirmation" },
];
const MAX_PLAN_ENTRIES = 24;

let PROVIDERS = Object.keys(providerNames);
const PROVIDER_LABELS = { ...providerNames };

const state = {
  errors: {},
  catalogs: {},            // provider → modèles live (tableau vide si indisponible)
  directory: [],
  plans: {},               // contexte → plan de travail (providers[]), null = défauts
  customized: new Set(),   // contextes ayant un plan enregistré
  status: {},              // contexte → { text, error }
  busy: new Set(),         // contextes en cours de sauvegarde / réinitialisation
  // Titres de conversations : ordre des modèles Workers AI essayés pour
  // générer le nom d'une nouvelle conversation (workspace_prefs « ai.title »).
  titleModels: [],
  titleCustomized: false,
  titleStatus: {},
};

let root = null;
let initialized = false;

const label = (provider) => PROVIDER_LABELS[provider] || provider;
const modelsOf = (provider) => state.catalogs[provider] ?? [];

async function loadProviders() {
  state.directory = await loadProviderDirectory();
  PROVIDERS = state.directory.map((provider) => provider.provider_id);
  for (const provider of state.directory) PROVIDER_LABELS[provider.provider_id] = provider.name || provider.provider_id;
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function api(path, options = {}) {
  const res = await authedFetch(path, options);
  const payload = await res.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

// Les nouvelles clés ne sont utilisées dans les plans que sur ajout explicite.
function defaultProviders(context = "") {
  const order = context === "luma_guard" ? ["workers"] : ["gemini", "groq", "workers"];
  return order
    .filter((p) => modelsOf(p).length)
    .map((p) => ({ provider: p, model: context === "luma_guard"
      ? (modelsOf(p).find(model => model.id === "@cf/meta/llama-3.3-70b-instruct-fp8-fast") || modelsOf(p)[0]).id
      : modelsOf(p)[0].id, use_search: context !== "luma_guard" && p === "gemini", halt_on_error: false, enabled: true }));
}

function planOf(ctxKey) {
  state.plans[ctxKey] ??= defaultProviders(ctxKey);
  return state.plans[ctxKey];
}

// Un modèle est valide s'il est renseigné et, quand le catalogue est connu,
// présent dans celui-ci.
function isAvailable(entry) {
  if (!entry.model) return false;
  const provider = state.directory.find((item) => item.provider_id === entry.provider);
  if (provider && !provider.enabled) return false;
  const models = modelsOf(entry.provider);
  return !models.length || models.some((m) => m.id === entry.model);
}

// Consulter les quotas ne doit modifier aucun plan du Workspace.
function renderCatalog() {
  const provider = document.getElementById("catalogProvider");
  const search = document.getElementById("catalogSearch");
  const model = document.getElementById("catalogModel");
  const quota = document.getElementById("catalogQuota");
  const previous = provider.value;
  provider.replaceChildren(...PROVIDERS.map(p => new Option(label(p) + " · " + modelsOf(p).length, p)));
  provider.value = PROVIDERS.includes(previous) ? previous : PROVIDERS.find(p => modelsOf(p).length) || PROVIDERS[0];
  provider.disabled = false;
  function filter() {
    const key = provider.value;
    const term = search.value.trim().toLowerCase();
    const matches = modelsOf(key).filter(m => (m.id + " " + m.label).toLowerCase().includes(term));
    const selected = model.value;
    model.replaceChildren(...matches.map(m => new Option(m.label || m.id, m.id)));
    if (matches.some(m => m.id === selected)) model.value = selected;
    model.disabled = !matches.length;
    search.disabled = !modelsOf(key).length;
    if (!matches.length) {
      model.append(new Option("Aucun modèle", ""));
      showQuota(quota);
      quota.textContent = state.errors[key] || (term ? "Aucun résultat" : "Aucun modèle compatible");
      return;
    }
    model.onchange = () => showQuota(quota, key, matches.find(m => m.id === model.value));
    model.onchange();
  }
  provider.onchange = () => { search.value = ""; filter(); };
  search.oninput = filter;
  filter();
}

let catalogVersion = 0;
async function loadCatalogs() {
  const version = ++catalogVersion;
  const catalogs = {}, errors = {};
  await Promise.all(PROVIDERS.map(async p => {
    try {
      catalogs[p] = await loadCatalog(p);
    } catch (error) {
      catalogs[p] = [];
      errors[p] = error.message || "Catalogue indisponible";
    }
  }));
  if (version !== catalogVersion) return;
  state.catalogs = catalogs;
  state.errors = errors;
  renderCatalog();
}

async function loadPlans() {
  const data = await api("/api/settings/workspace", { method: "GET" });
  for (const ctx of CONTEXTS) {
    const providers = data?.prefs?.[`ai.${ctx.key}`]?.value?.providers;
    if (Array.isArray(providers) && providers.length) {
      state.plans[ctx.key] = providers.map((e) => ({ ...e }));
      state.customized.add(ctx.key);
    }
  }
  const titleModels = data?.prefs?.["ai.title"]?.value?.models;
  if (Array.isArray(titleModels) && titleModels.length) {
    state.titleModels = titleModels.filter((m) => typeof m === "string");
    state.titleCustomized = true;
  }
}

// ---------- Rendu ----------

function iconButton({ action, title, icon: iconName, dir, danger = false, disabled = false }) {
  const btn = el("button", `aip-icon-btn${danger ? " is-danger" : ""}`);
  btn.type = "button";
  btn.dataset.action = action;
  if (dir) btn.dataset.dir = dir;
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.innerHTML = uiIcon(iconName, 14);
  btn.disabled = disabled;
  return btn;
}

function buildRow(entry, index, plan, busy) {
  const li = el("li", "aip-row");
  li.dataset.index = String(index);

  const pos = el("span", "aip-pos", String(index + 1));
  pos.setAttribute("aria-hidden", "true");

  const main = el("div", "aip-main");
  main.append(el("span", "aip-name", label(entry.provider)));

  // Modèle : uniquement ceux du catalogue live.
  const models = modelsOf(entry.provider);
  const select = el("select", "field-input aip-model");
  select.dataset.field = "model";
  select.setAttribute("aria-label", `Modèle ${label(entry.provider)}`);
  select.disabled = busy;
  const selectableModels = models.filter((model) => !plan.some((other, otherIndex) => otherIndex !== index && other.provider === entry.provider && other.model === model.id));
  if (!models.length) {
    select.append(new Option("Catalogue indisponible", ""));
    select.disabled = true;
  } else {
    if (entry.model && !selectableModels.some((m) => m.id === entry.model)) {
      const stale = new Option(`${entry.model} — indisponible`, entry.model);
      stale.title = "Ce modèle n’est plus disponible pour cette ligne. Choisissez un autre modèle.";
      select.append(stale);
    }
    for (const m of selectableModels) {
      const opt = new Option(`${m.label || m.id}${m.cost ? ` · ${m.cost}` : ""}`, m.id);
      opt.title = [m.description, m.quality ? `Qualité : ${m.quality}` : ""].filter(Boolean).join(" — ");
      select.append(opt);
    }
  }
  select.value = entry.model || "";

  const flags = el("div", "aip-flags");
  const flag = (text, field, checked, title) => {
    const lab = el("label", "aip-flag");
    lab.title = title;
    const input = el("input");
    input.type = "checkbox";
    input.dataset.field = field;
    input.checked = checked;
    input.disabled = busy;
    lab.append(input, el("span", "", text));
    return lab;
  };
  flags.append(
    flag("AI Search", "use_search", !!entry.use_search, "Injecter du contexte AI Search avant l'appel"),
    flag("Bloquer si échec", "halt_on_error", !!entry.halt_on_error, "Si ce provider échoue, ne pas essayer les suivants"),
    flag("Désactivé", "disabled", entry.enabled === false, "Ignorer ce provider pour ce contexte"),
  );
  const quota = el("div", "model-quota");
  quota.setAttribute("role", "status");
  showQuota(quota, entry.provider, models.find(m => m.id === entry.model));
  main.append(select, quota, flags);

  const tools = el("div", "aip-tools");
  const name = label(entry.provider);
  const unusedModels = models.filter((model) => !plan.some((other, otherIndex) => otherIndex !== index && other.provider === entry.provider && other.model === model.id));
  tools.append(
    iconButton({ action: "move", dir: "-1", title: `Monter ${name}`, icon: "chevron-up", disabled: busy || index === 0 }),
    iconButton({ action: "move", dir: "1", title: `Descendre ${name}`, icon: "chevron-down", disabled: busy || index === plan.length - 1 }),
    iconButton({ action: "duplicate", title: `Ajouter ${name} avec un autre modèle`, icon: "copy", disabled: busy || plan.length >= MAX_PLAN_ENTRIES || models.length < 2 || !unusedModels.some((model) => model.id !== entry.model) }),
    iconButton({ action: "remove", title: `Retirer ${name}`, icon: "x", danger: true, disabled: busy }),
  );

  li.append(pos, main, tools);
  return li;
}

function buildCard(ctx) {
  const busy = state.busy.has(ctx.key);
  const plan = planOf(ctx.key);
  const custom = state.customized.has(ctx.key);

  const card = el("article", "settings-panel bento-block aip-card");
  card.dataset.ctx = ctx.key;

  const head = el("header", "aip-card-head");
  head.append(
    el("h4", "aip-card-title", ctx.label),
    el("span", `aip-badge${custom ? " is-custom" : ""}`, custom ? "Personnalisé" : "Par défaut"),
    el("p", "aip-card-hint", ctx.hint),
  );

  const list = el("ol", "aip-list");
  list.setAttribute("aria-label", `Ordre des fournisseurs — ${ctx.label}`);
  plan.forEach((entry, i) => list.append(buildRow(entry, i, plan, busy)));
  if (!plan.length) list.append(el("li", "aip-empty", "Ajoutez un fournisseur disponible ou configurez une clé API."));

  const add = el("div", "aip-add");
  for (const p of PROVIDERS) {
    const available = modelsOf(p).filter((model) => !plan.some((entry) => entry.provider === p && entry.model === model.id));
    if (!available.length) continue;
    const btn = el("button", "button secondary aip-add-btn", `+ ${label(p)} · ${available[0].label || available[0].id}`);
    btn.type = "button";
    btn.dataset.action = "add";
    btn.dataset.provider = p;
    btn.dataset.model = available[0].id;
    btn.disabled = busy || plan.length >= MAX_PLAN_ENTRIES;
    add.append(btn);
  }

  const foot = el("div", "aip-foot");
  const save = el("button", "button primary", busy ? "Enregistrement…" : "Enregistrer");
  save.type = "button";
  save.dataset.action = "save";
  save.disabled = busy;
  const reset = el("button", "button secondary", "Réinitialiser");
  reset.type = "button";
  reset.dataset.action = "reset";
  reset.disabled = busy || !custom;
  const st = state.status[ctx.key];
  const status = el("span", `aip-status${st?.error ? " is-error" : ""}`, st?.text || "");
  status.setAttribute("role", "status");
  foot.append(save, reset, status);

  card.append(head, list, add, foot);
  return card;
}

function renderCard(ctxKey) {
  const ctx = CONTEXTS.find((c) => c.key === ctxKey);
  const current = root?.querySelector(`[data-ctx="${ctxKey}"]`);
  if (!ctx || !current) return;
  const next = buildCard(ctx);
  current.replaceWith(next);
  return next;
}

function setStatus(ctxKey, text, error = false) {
  state.status[ctxKey] = { text, error };
  const node = root?.querySelector(`[data-ctx="${ctxKey}"] .aip-status`);
  if (node) {
    node.textContent = text;
    node.classList.toggle("is-error", error);
  }
}

function renderAll() {
  root.replaceChildren(...CONTEXTS.map(buildCard), renderTitleCard());
}

// ---------- Carte « Titres de conversations » ----------
// Ordre des modèles Workers AI essayés pour nommer les conversations :
// le premier qui renvoie un titre valide gagne, sinon le suivant, et à
// défaut le titre heuristique côté worker.

const TITLE_KEY = "title";

function titleModelLabel(id) {
  const m = modelsOf("workers").find((x) => x.id === id);
  return m?.label || id;
}

function buildTitleRow(id, index, busy) {
  const li = el("li", "aip-row");
  li.dataset.tindex = String(index);

  li.append(el("span", "aip-pos", String(index + 1)));

  const main = el("div", "aip-main");
  main.append(el("span", "aip-name", titleModelLabel(id)));

  const models = modelsOf("workers");
  const select = el("select", "field-input aip-model");
  select.dataset.tfield = "model";
  select.setAttribute("aria-label", `Modèle de titrage ${index + 1}`);
  select.disabled = busy || !models.length;
  if (id && !models.some((m) => m.id === id)) {
    const stale = new Option(`${id} — indisponible`, id);
    stale.title = "Ce modèle n'est plus proposé. Choisissez-en un autre.";
    select.append(stale);
  }
  for (const m of models) {
    const opt = new Option(m.label || m.id, m.id);
    opt.title = [m.description, m.quality ? `Qualité : ${m.quality}` : ""].filter(Boolean).join(" — ");
    select.append(opt);
  }
  select.value = id;
  main.append(select);

  const tools = el("div", "aip-tools");
  tools.append(
    iconButton({ action: "tmove", dir: "-1", title: "Monter", icon: "chevron-up", disabled: busy || index === 0 }),
    iconButton({ action: "tmove", dir: "1", title: "Descendre", icon: "chevron-down", disabled: busy || index === state.titleModels.length - 1 }),
    iconButton({ action: "tremove", title: "Retirer", icon: "x", danger: true, disabled: busy }),
  );

  li.append(main, tools);
  return li;
}

function renderTitleCard() {
  const busy = state.busy.has(TITLE_KEY);
  const custom = state.titleCustomized;

  const card = el("article", "settings-panel bento-block aip-card");
  card.dataset.tcard = "";

  const head = el("header", "aip-card-head");
  head.append(
    el("h4", "aip-card-title", "Titres de conversations"),
    el("span", `aip-badge${custom ? " is-custom" : ""}`, custom ? "Personnalisé" : "Par défaut"),
    el("p", "aip-card-hint", "Ordre des modèles Workers AI essayés pour générer le titre d'une nouvelle conversation — le premier qui répond valide gagne. Laisser vide utilise llama-3.2-3b."),
  );

  const list = el("ol", "aip-list");
  list.setAttribute("aria-label", "Priorité des modèles pour les titres");
  state.titleModels.forEach((id, i) => list.append(buildTitleRow(id, i, busy)));
  if (!state.titleModels.length) list.append(el("li", "aip-empty", "Aucun modèle — le modèle par défaut sera utilisé."));

  const add = el("div", "aip-add");
  const unused = modelsOf("workers").filter((m) => !state.titleModels.includes(m.id));
  if (unused.length) {
    const pick = el("select", "field-input");
    pick.dataset.tfield = "add-model";
    pick.setAttribute("aria-label", "Modèle à ajouter");
    pick.disabled = busy;
    for (const m of unused) pick.append(new Option(m.label || m.id, m.id));
    const btn = el("button", "button secondary aip-add-btn", "+ Ajouter");
    btn.type = "button";
    btn.dataset.action = "tadd";
    btn.disabled = busy;
    btn.dataset.model = unused[0].id;
    add.append(pick, btn);
    pick.addEventListener("change", () => { btn.dataset.model = pick.value; });
  }

  const foot = el("div", "aip-foot");
  const save = el("button", "button primary", busy ? "Enregistrement…" : "Enregistrer");
  save.type = "button";
  save.dataset.action = "tsave";
  save.disabled = busy;
  const reset = el("button", "button secondary", "Réinitialiser");
  reset.type = "button";
  reset.dataset.action = "treset";
  reset.disabled = busy || !custom;
  const st = state.titleStatus;
  const status = el("span", `aip-status${st?.error ? " is-error" : ""}`, st?.text || "");
  status.setAttribute("role", "status");
  foot.append(save, reset, status);

  card.append(head, list, add, foot);
  return card;
}

function renderTitleCardInPlace() {
  const current = root?.querySelector("[data-tcard]");
  if (!current) return;
  current.replaceWith(renderTitleCard());
}

function setTitleStatus(text, error = false) {
  state.titleStatus = { text, error };
  const node = root?.querySelector("[data-tcard] .aip-status");
  if (node) {
    node.textContent = text;
    node.classList.toggle("is-error", error);
  }
}

async function saveTitleModels() {
  state.busy.add(TITLE_KEY);
  setTitleStatus("");
  renderTitleCardInPlace();
  try {
    const models = state.titleModels.filter((m) => typeof m === "string" && m);
    await api("/api/settings/workspace", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setting: "ai.title", value: { models } }),
    });
    state.titleCustomized = models.length > 0;
    state.titleStatus = { text: "Enregistré", error: false };
  } catch (e) {
    state.titleStatus = { text: `Échec : ${e?.message || e}`, error: true };
  } finally {
    state.busy.delete(TITLE_KEY);
    renderTitleCardInPlace();
  }
}

async function resetTitleModels() {
  state.busy.add(TITLE_KEY);
  renderTitleCardInPlace();
  try {
    await api("/api/settings/workspace", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setting: "ai.title" }),
    });
    state.titleModels = [];
    state.titleCustomized = false;
    state.titleStatus = { text: "Réinitialisé aux défauts", error: false };
  } catch (e) {
    state.titleStatus = { text: `Échec : ${e?.message || e}`, error: true };
  } finally {
    state.busy.delete(TITLE_KEY);
    renderTitleCardInPlace();
  }
}

function renderError(message) {
  root.replaceChildren(el("p", "state-msg", `Impossible de charger les préférences IA : ${message}`));
}

// ---------- Actions ----------

// Après un re-rendu de carte, rend le focus au contrôle équivalent (repli : Enregistrer).
function refocus(ctxKey, selector) {
  const card = renderCard(ctxKey);
  const target = card?.querySelector(`${selector}:not([disabled])`) || card?.querySelector('[data-action="save"]');
  target?.focus();
}

function editEntry(ctxKey, index, mutate) {
  const entry = planOf(ctxKey)[index];
  if (!entry) return;
  mutate(entry);
  setStatus(ctxKey, "");
}

async function save(ctxKey) {
  const ctx = CONTEXTS.find((c) => c.key === ctxKey);
  const plan = planOf(ctxKey);
  if (!plan.length) return setStatus(ctxKey, "Ajoutez au moins un fournisseur.", true);
  if (plan.length > MAX_PLAN_ENTRIES) return setStatus(ctxKey, `Limite de ${MAX_PLAN_ENTRIES} modèles par priorité.`, true);
  const bad = plan.find((e) => !isAvailable(e));
  if (bad) {
    return setStatus(ctxKey, `Modèle indisponible pour ${label(bad.provider)} — choisissez-en un autre.`, true);
  }

  state.busy.add(ctxKey);
  setStatus(ctxKey, "");
  renderCard(ctxKey);
  try {
    const providers = plan.map((e) => ({
      provider: e.provider,
      model: e.model,
      use_search: !!e.use_search,
      halt_on_error: !!e.halt_on_error,
      enabled: e.enabled !== false,
    }));
    await api("/api/settings/workspace", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setting: `ai.${ctx.key}`, value: { providers } }),
    });
    state.customized.add(ctxKey);
    state.status[ctxKey] = { text: "Enregistré", error: false };
  } catch (e) {
    state.status[ctxKey] = { text: `Échec : ${e?.message || e}`, error: true };
  } finally {
    state.busy.delete(ctxKey);
    refocus(ctxKey, "save");
  }
}

async function reset(ctxKey) {
  state.busy.add(ctxKey);
  renderCard(ctxKey);
  try {
    await api("/api/settings/workspace", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ setting: `ai.${ctxKey}` }),
    });
    state.plans[ctxKey] = null;
    state.customized.delete(ctxKey);
    state.status[ctxKey] = { text: "Réinitialisé aux défauts", error: false };
  } catch (e) {
    state.status[ctxKey] = { text: `Échec : ${e?.message || e}`, error: true };
  } finally {
    state.busy.delete(ctxKey);
    refocus(ctxKey, "reset");
  }
}

function onTitleClick(btn) {
  if (btn.disabled) return;
  switch (btn.dataset.action) {
    case "tmove": {
      const i = Number(btn.closest("[data-tindex]")?.dataset.tindex);
      const j = i + Number(btn.dataset.dir);
      if (i < 0 || j < 0 || j >= state.titleModels.length) return;
      [state.titleModels[i], state.titleModels[j]] = [state.titleModels[j], state.titleModels[i]];
      setTitleStatus("");
      renderTitleCardInPlace();
      break;
    }
    case "tremove": {
      const i = Number(btn.closest("[data-tindex]")?.dataset.tindex);
      state.titleModels.splice(i, 1);
      setTitleStatus("");
      renderTitleCardInPlace();
      break;
    }
    case "tadd": {
      const id = btn.dataset.model;
      if (id && !state.titleModels.includes(id)) {
        state.titleModels.push(id);
        setTitleStatus("");
        renderTitleCardInPlace();
      }
      break;
    }
    case "tsave": saveTitleModels(); break;
    case "treset": resetTitleModels(); break;
  }
}

function onClick(event) {
  const btn = event.target.closest("[data-action]");
  if (!btn || !root.contains(btn)) return;
  if (btn.closest("[data-tcard]")) { onTitleClick(btn); return; }
  const ctxKey = btn.closest("[data-ctx]")?.dataset.ctx;
  if (!ctxKey || btn.disabled) return;
  const index = Number(btn.closest("[data-index]")?.dataset.index);

  switch (btn.dataset.action) {
    case "move": {
      const plan = planOf(ctxKey);
      const j = index + Number(btn.dataset.dir);
      if (j < 0 || j >= plan.length) return;
      [plan[index], plan[j]] = [plan[j], plan[index]];
      refocus(ctxKey, `[data-action="move"][data-dir="${btn.dataset.dir}"]`);
      break;
    }
    case "remove":
      planOf(ctxKey).splice(index, 1);
      refocus(ctxKey, '[data-action="add"]');
      break;
    case "add": {
      const provider = btn.dataset.provider;
      const selected = btn.dataset.model;
      if (!selected || planOf(ctxKey).some((entry) => entry.provider === provider && entry.model === selected)) return;
      planOf(ctxKey).push({ provider, model: selected, use_search: false, halt_on_error: false, enabled: true });
      refocus(ctxKey, `[data-action="add"][data-provider="${provider}"]`);
      break;
    }
    case "duplicate": {
      const original = planOf(ctxKey)[index];
      if (!original) return;
      const model = modelsOf(original.provider).find((candidate) => candidate.id !== original.model &&
        !planOf(ctxKey).some((entry) => entry.provider === original.provider && entry.model === candidate.id));
      if (!model) return;
      planOf(ctxKey).splice(index + 1, 0, { ...original, model: model.id });
      refocus(ctxKey, `[data-action="duplicate"]`);
      break;
    }
    case "save":
      save(ctxKey);
      break;
    case "reset":
      reset(ctxKey);
      break;
  }
}

function onChange(event) {
  const input = event.target;
  // Carte « Titres de conversations » : select de modèle dans une ligne.
  if (input.dataset.tfield === "model") {
    const i = Number(input.closest("[data-tindex]")?.dataset.tindex);
    if (Number.isInteger(i) && i >= 0 && i < state.titleModels.length) {
      state.titleModels[i] = input.value;
      setTitleStatus("");
    }
    return;
  }
  const field = input.dataset.field;
  if (!field) return;
  const ctxKey = input.closest("[data-ctx]")?.dataset.ctx;
  const index = Number(input.closest("[data-index]")?.dataset.index);
  if (!ctxKey) return;

  if (field === "model") {
    editEntry(ctxKey, index, (e) => { e.model = input.value; });
    const { provider } = planOf(ctxKey)[index];
    showQuota(input.closest(".aip-row").querySelector(".model-quota"), provider,
      modelsOf(provider).find(m => m.id === input.value));
  } else if (field === "disabled") {
    editEntry(ctxKey, index, (e) => { e.enabled = !input.checked; });
  } else {
    editEntry(ctxKey, index, (e) => { e[field] = input.checked; });
  }
}

export async function initAiPrefs() {
  root = document.getElementById("aiPrefsRoot");
  if (!root) return;
  if (!initialized) {
    initialized = true;
    root.addEventListener("click", onClick);
    root.addEventListener("change", onChange);
  }
  root.replaceChildren(el("p", "state-msg", "Chargement des modèles…"));
  try {
    await loadProviders();
    await loadCatalogs();
    await loadPlans();
    renderAll();
  } catch (e) {
    renderError(e?.message || String(e));
  }
}

export async function refreshCatalogs() {
  if (!root) return;
  await loadCatalogs();
  renderAll();
}
