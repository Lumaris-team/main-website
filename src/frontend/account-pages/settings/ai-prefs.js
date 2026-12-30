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
  expanded: new Set(),
  titleExpanded: false,
  catalogRefreshing: false,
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

function removeButton(action, title, disabled = false) {
  const btn = el("button", "aip-remove-btn");
  btn.type = "button";
  btn.dataset.action = action;
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.disabled = disabled;
  btn.innerHTML = `${uiIcon("x", 14)}<span>Retirer</span>`;
  return btn;
}

function buildRow(entry, index, plan, busy) {
  const li = el("li", "aip-row");
  li.dataset.index = String(index);

  const pos = el("span", "aip-pos", String(index + 1));
  pos.setAttribute("aria-hidden", "true");

  const main = el("div", "aip-main");
  main.append(el("span", "aip-name", label(entry.provider)));

  // Keep the saved model visible when its provider catalogue is unavailable.
  // A blank, disabled select makes a saved priority look broken.
  const models = modelsOf(entry.provider);
  const selectableModels = models.filter((model) => !plan.some((other, otherIndex) => otherIndex !== index && other.provider === entry.provider && other.model === model.id));
  let modelControl;
  if (!models.length) {
    modelControl = el("div", "aip-model-unavailable", entry.model ? `${entry.model} · catalogue à actualiser` : "Aucun modèle chargé · actualisez le catalogue");
    modelControl.setAttribute("role", "status");
  } else {
    const select = el("select", "field-input aip-model");
    select.dataset.field = "model";
    select.setAttribute("aria-label", `Modèle ${label(entry.provider)}`);
    select.disabled = busy;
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
    select.value = entry.model || "";
    modelControl = select;
  }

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
  main.append(modelControl, quota, flags);

  const tools = el("div", "aip-tools");
  const name = label(entry.provider);
  const unusedModels = models.filter((model) => !plan.some((other, otherIndex) => otherIndex !== index && other.provider === entry.provider && other.model === model.id));
  tools.append(
    iconButton({ action: "move", dir: "-1", title: `Monter ${name}`, icon: "chevron-up", disabled: busy || index === 0 }),
    iconButton({ action: "move", dir: "1", title: `Descendre ${name}`, icon: "chevron-down", disabled: busy || index === plan.length - 1 }),
    iconButton({ action: "duplicate", title: `Ajouter ${name} avec un autre modèle`, icon: "copy", disabled: busy || plan.length >= MAX_PLAN_ENTRIES || models.length < 2 || !unusedModels.some((model) => model.id !== entry.model) }),
    removeButton("remove", `Retirer ${name}`, busy),
  );

  li.append(pos, main, tools);
  return li;
}

function buildCard(ctx) {
  const busy = state.busy.has(ctx.key);
  const plan = planOf(ctx.key);
  const custom = state.customized.has(ctx.key);

  const card = el("details", "settings-panel bento-block aip-card");
  card.dataset.ctx = ctx.key;
  card.open = state.expanded.has(ctx.key);
  card.addEventListener("toggle", () => {
    if (card.open) state.expanded.add(ctx.key);
    else state.expanded.delete(ctx.key);
  });

  const summary = el("summary", "aip-card-summary");
  const head = el("div", "aip-card-head");
  head.append(
    el("h4", "aip-card-title", ctx.label),
    el("span", `aip-badge${custom ? " is-custom" : ""}`, custom ? "Personnalisé" : "Par défaut"),
  );
  const enabledCount = plan.filter((entry) => entry.enabled !== false).length;
  const preview = plan[0] ? `Priorité : ${label(plan[0].provider)} · ${enabledCount}/${plan.length} active(s)` : "Aucune priorité configurée";
  summary.append(head, el("span", "aip-summary-preview", preview), el("span", "aip-summary-action", "Configurer"), el("span", "aip-disclosure", "⌄"));

  const list = el("ol", "aip-list");
  list.setAttribute("aria-label", `Ordre des fournisseurs — ${ctx.label}`);
  plan.forEach((entry, i) => list.append(buildRow(entry, i, plan, busy)));
  if (!plan.length) list.append(el("li", "aip-empty", "Ajoutez un fournisseur disponible ou configurez une clé API."));

  const add = buildAddPicker(ctx.key);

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

  const body = el("div", "aip-card-body");
  body.append(el("p", "aip-card-hint", ctx.hint), list, add, foot);
  card.append(summary, body);
  return card;
}

function modelsAvailableFor(provider, plan) {
  return modelsOf(provider).filter((model) => !plan.some((entry) => entry.provider === provider && entry.model === model.id));
}

function updateAddPicker(card, ctxKey) {
  if (!card) return;
  const plan = planOf(ctxKey);
  const providerSelect = card.querySelector("[data-add-provider]");
  const modelSelect = card.querySelector("[data-add-model]");
  const button = card.querySelector('[data-action="add"]');
  const refresh = card.querySelector('[data-action="refresh-catalogs"]');
  const note = card.querySelector(".aip-add-note");
  if (!providerSelect || !modelSelect || !button || !refresh || !note) return;

  const previousProvider = providerSelect.value;
  const eligible = PROVIDERS.map((provider) => ({ provider, models: modelsAvailableFor(provider, plan) }))
    .filter((entry) => entry.models.length);
  providerSelect.replaceChildren(...eligible.map((entry) => new Option(`${label(entry.provider)} · ${entry.models.length} disponible(s)`, entry.provider)));
  const provider = eligible.some((entry) => entry.provider === previousProvider) ? previousProvider : eligible[0]?.provider || "";
  providerSelect.value = provider;
  const models = eligible.find((entry) => entry.provider === provider)?.models || [];
  modelSelect.replaceChildren(...models.map((model) => new Option(model.label || model.id, model.id)));
  modelSelect.value = models[0]?.id || "";

  const atLimit = plan.length >= MAX_PLAN_ENTRIES;
  const unavailable = !eligible.length || atLimit;
  providerSelect.hidden = unavailable;
  modelSelect.hidden = unavailable;
  button.hidden = unavailable;
  providerSelect.disabled = state.busy.has(ctxKey) || state.catalogRefreshing || atLimit || !eligible.length;
  modelSelect.disabled = state.busy.has(ctxKey) || state.catalogRefreshing || atLimit || !models.length;
  button.dataset.provider = provider;
  button.dataset.model = modelSelect.value;
  button.disabled = state.busy.has(ctxKey) || state.catalogRefreshing || atLimit || !provider || !modelSelect.value;
  refresh.disabled = state.busy.has(ctxKey) || state.catalogRefreshing;

  const catalogueErrors = PROVIDERS.filter((key) => state.errors[key]).map((key) => `${label(key)} : ${state.errors[key]}`);
  if (state.errors.refresh) catalogueErrors.push(state.errors.refresh);
  if (atLimit) note.textContent = `Limite atteinte : ${MAX_PLAN_ENTRIES} modèles dans cette priorité.`;
  else if (eligible.length) {
    const count = eligible.reduce((total, entry) => total + entry.models.length, 0);
    note.textContent = catalogueErrors.length ? `${count} autre(s) modèle(s) disponible(s). Catalogue à vérifier : ${catalogueErrors.slice(0, 2).join(" · ")}` : `${count} autre(s) modèle(s) disponible(s).`;
  } else if (catalogueErrors.length) note.textContent = `Aucun autre modèle chargé. Actualisez le catalogue ou vérifiez les clés des fournisseurs. ${catalogueErrors.slice(0, 2).join(" · ")}`;
  else if (PROVIDERS.every((key) => !modelsOf(key).length)) note.textContent = "Aucun modèle n’a été renvoyé. Actualisez les catalogues ou vérifiez les clés des fournisseurs.";
  else note.textContent = "Tous les modèles disponibles sont déjà dans cette priorité.";
}

function buildAddPicker(ctxKey) {
  const add = el("div", "aip-add-picker");
  add.append(el("span", "aip-add-label", "Ajouter une priorité"));
  const provider = el("select", "field-input");
  provider.dataset.addProvider = "";
  provider.setAttribute("aria-label", `Fournisseur à ajouter — ${CONTEXTS.find((item) => item.key === ctxKey)?.label || ctxKey}`);
  const model = el("select", "field-input");
  model.dataset.addModel = "";
  model.setAttribute("aria-label", "Modèle à ajouter");
  const button = el("button", "button secondary aip-add-btn", "+ Ajouter un modèle");
  button.type = "button";
  button.dataset.action = "add";
  const refresh = el("button", "button secondary aip-refresh-btn", "Actualiser les modèles");
  refresh.type = "button";
  refresh.dataset.action = "refresh-catalogs";
  const note = el("span", "aip-add-note");
  note.setAttribute("role", "status");
  add.append(provider, model, button, refresh, note);
  updateAddPicker(add, ctxKey);
  return add;
}

function renderCard(ctxKey) {
  const ctx = CONTEXTS.find((c) => c.key === ctxKey);
  const current = root?.querySelector(`[data-ctx="${ctxKey}"]`);
  if (!ctx || !current) return;
  if (current instanceof HTMLDetailsElement) {
    if (current.open) state.expanded.add(ctxKey);
    else state.expanded.delete(ctxKey);
  }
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
  let modelControl;
  if (!models.length) {
    modelControl = el("div", "aip-model-unavailable", id ? `${id} · catalogue à actualiser` : "Aucun modèle chargé · actualisez le catalogue");
    modelControl.setAttribute("role", "status");
  } else {
    const select = el("select", "field-input aip-model");
    select.dataset.tfield = "model";
    select.setAttribute("aria-label", `Modèle de titrage ${index + 1}`);
    select.disabled = busy;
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
    modelControl = select;
  }
  main.append(modelControl);

  const tools = el("div", "aip-tools");
  tools.append(
    iconButton({ action: "tmove", dir: "-1", title: "Monter", icon: "chevron-up", disabled: busy || index === 0 }),
    iconButton({ action: "tmove", dir: "1", title: "Descendre", icon: "chevron-down", disabled: busy || index === state.titleModels.length - 1 }),
    removeButton("tremove", `Retirer ${titleModelLabel(id)}`, busy),
  );

  li.append(main, tools);
  return li;
}

function renderTitleCard() {
  const busy = state.busy.has(TITLE_KEY);
  const custom = state.titleCustomized;

  const card = el("details", "settings-panel bento-block aip-card aip-title-card");
  card.dataset.tcard = "";
  card.open = state.titleExpanded;
  card.addEventListener("toggle", () => { state.titleExpanded = card.open; });

  const summary = el("summary", "aip-card-summary");
  const head = el("div", "aip-card-head");
  head.append(
    el("h4", "aip-card-title", "Titres de conversations"),
    el("span", `aip-badge${custom ? " is-custom" : ""}`, custom ? "Personnalisé" : "Par défaut"),
  );
  summary.append(head, el("span", "aip-summary-preview", `${state.titleModels.length} modèle(s) de titrage`), el("span", "aip-summary-action", "Configurer"), el("span", "aip-disclosure", "⌄"));

  const list = el("ol", "aip-list");
  list.setAttribute("aria-label", "Priorité des modèles pour les titres");
  state.titleModels.forEach((id, i) => list.append(buildTitleRow(id, i, busy)));
  if (!state.titleModels.length) list.append(el("li", "aip-empty", "Aucun modèle — le modèle par défaut sera utilisé."));

  const add = el("div", "aip-add-picker aip-title-add");
  const unused = modelsOf("workers").filter((m) => !state.titleModels.includes(m.id));
  add.append(el("span", "aip-add-label", "Ajouter une priorité"));
  if (unused.length) {
    const pick = el("select", "field-input");
    pick.dataset.tfield = "add-model";
    pick.setAttribute("aria-label", "Modèle à ajouter");
    pick.disabled = busy;
    for (const m of unused) pick.append(new Option(m.label || m.id, m.id));
    const btn = el("button", "button secondary aip-add-btn", "+ Ajouter le modèle");
    btn.type = "button";
    btn.dataset.action = "tadd";
    btn.disabled = busy || !unused.length;
    btn.dataset.model = unused[0].id;
    add.append(pick, btn);
    const refresh = el("button", "button secondary aip-refresh-btn", "Actualiser les modèles");
    refresh.type = "button";
    refresh.dataset.action = "trefresh-catalogs";
    refresh.disabled = busy || state.catalogRefreshing;
    add.append(refresh);
  } else {
    const note = modelsOf("workers").length
      ? "Tous les modèles Workers AI disponibles sont déjà dans cette priorité."
      : state.errors.workers || state.errors.refresh || "Le catalogue Workers AI est vide ou indisponible. Vérifiez les réglages du fournisseur IA.";
    add.append(el("span", "aip-add-note", note));
    const refresh = el("button", "button secondary aip-refresh-btn", "Actualiser les modèles");
    refresh.type = "button";
    refresh.dataset.action = "trefresh-catalogs";
    refresh.disabled = busy || state.catalogRefreshing;
    add.append(refresh);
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

  const body = el("div", "aip-card-body");
  body.append(el("p", "aip-card-hint", "Ordre des modèles Workers AI essayés pour générer le titre d'une nouvelle conversation — le premier qui répond valide gagne. Laisser vide utilise llama-3.2-3b."), list, add, foot);
  card.append(summary, body);
  return card;
}

function renderTitleCardInPlace() {
  const current = root?.querySelector("[data-tcard]");
  if (!current) return;
  state.titleExpanded = current.open;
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
  // An empty custom list has the same runtime behavior as deleting the
  // override: restore the account's default provider order.
  if (!plan.length) return reset(ctxKey);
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
      const id = btn.closest("[data-tcard]")?.querySelector('[data-tfield="add-model"]')?.value || btn.dataset.model;
      if (id && !state.titleModels.includes(id)) {
        state.titleModels.push(id);
        setTitleStatus("");
        renderTitleCardInPlace();
      }
      break;
    }
    case "tsave": saveTitleModels(); break;
    case "treset": resetTitleModels(); break;
    case "trefresh-catalogs": refreshCatalogs(); break;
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
    case "refresh-catalogs":
      refreshCatalogs();
      break;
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
  if (input.dataset.tfield === "add-model") {
    const button = input.closest("[data-tcard]")?.querySelector('[data-action="tadd"]');
    if (button) button.dataset.model = input.value;
    return;
  }
  if (input.dataset.tfield === "model") {
    const i = Number(input.closest("[data-tindex]")?.dataset.tindex);
    if (Number.isInteger(i) && i >= 0 && i < state.titleModels.length) {
      state.titleModels[i] = input.value;
      setTitleStatus("");
    }
    return;
  }
  if (input.hasAttribute("data-add-provider")) {
    const card = input.closest("[data-ctx]");
    updateAddPicker(card, card?.dataset.ctx);
    return;
  }
  if (input.hasAttribute("data-add-model")) {
    const card = input.closest("[data-ctx]");
    const ctxKey = card?.dataset.ctx;
    const button = input.closest(".aip-add-picker")?.querySelector('[data-action="add"]');
    if (button) {
      button.dataset.model = input.value;
      button.disabled = !input.value || !ctxKey || state.busy.has(ctxKey) || state.catalogRefreshing || planOf(ctxKey).length >= MAX_PLAN_ENTRIES;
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
    updateAddPicker(input.closest("[data-ctx]"), ctxKey);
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
  if (!root || state.catalogRefreshing) return;
  state.catalogRefreshing = true;
  root.querySelectorAll('[data-action="refresh-catalogs"], [data-action="trefresh-catalogs"]').forEach((button) => {
    button.disabled = true;
    button.textContent = "Actualisation…";
  });
  try {
    delete state.errors.refresh;
    await loadProviders();
    await loadCatalogs();
  } catch (error) {
    state.errors.refresh = error?.message || "Impossible d’actualiser les modèles";
  } finally {
    state.catalogRefreshing = false;
    renderAll();
  }
}
