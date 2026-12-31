// Préférences IA — ordre des modèles par usage, et consultation des catalogues.
//
// Chaque usage stocke un plan ordonné dans workspace_prefs « ai.<usage> » :
//   { providers: [{ provider, model, use_search, halt_on_error, enabled }] }
// Les titres de conversations (« ai.title ») utilisent { models: [id] },
// toujours sur Workers AI.
//
// Les modèles viennent du catalogue du compte. La dernière liste enregistrée
// s'affiche tout de suite, puis chaque fournisseur est actualisé séparément :
// un fournisseur en panne ne bloque ni les autres, ni l'ajout d'un modèle.

import { providerNames, loadCatalog, loadProviderDirectory, showQuota } from "/lib/ai-models.js";
import { authedFetch } from "/lib/auth.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const CONTEXTS = [
  { key: "lesson", label: "Création de leçon", hint: "Plans de cours, sections, édition et définitions." },
  { key: "revision", label: "Révision", hint: "Flashcards, sessions d’apprentissage et synthèses." },
  { key: "exercise", label: "Exercices et tests", hint: "Activités, examens blancs et sessions d’exercices." },
  { key: "assistant", label: "Assistant", hint: "Questions posées dans les chapitres et assistant de l’espace de travail." },
  { key: "luma", label: "Luma, assistant vocal", hint: "Modèles utilisés pendant une conversation avec Luma." },
  { key: "luma_guard", label: "Luma, vérification des actions", hint: "Contrôle chaque modification avant confirmation. Choisissez un modèle différent de celui de Luma." },
  { key: "title", label: "Titres de conversations", titles: true,
    hint: "Modèles Workers AI qui nomment les nouvelles conversations. Sans choix de votre part, Llama 3.2 3B est utilisé." },
];
const MAX_PLAN_ENTRIES = 24;
const MAX_RESULTS = 80;
const GUARD_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const state = {
  directory: [],
  catalogs: {},            // fournisseur → modèles
  errors: {},              // fournisseur → message de la dernière lecture
  loading: new Set(),      // fournisseurs en cours de lecture
  refresh: null,           // promesse de l'actualisation en cours
  plans: {},               // usage → plan modifiable ; absent = défauts
  customized: new Set(),
  status: {},
  busy: new Set(),
  expanded: new Set(),
  picker: null,            // { key, index (null = ajout), provider, query }
  catalog: { provider: "", query: "", model: "" },
};

let root = null;
let catalogRoot = null;
let ready = false;

// ---------- Données ----------

const contextOf = (key) => CONTEXTS.find((ctx) => ctx.key === key);
const providerOf = (id) => state.directory.find((item) => item.provider_id === id);
const label = (id) => providerOf(id)?.name || providerNames[id] || id;
const modelsOf = (id) => state.catalogs[id] || [];
const modelOf = (provider, id) => modelsOf(provider).find((model) => model.id === id);
const modelLabel = (provider, id) => modelOf(provider, id)?.label || id;
const activeProviders = () => state.directory.filter((item) => item.enabled !== false).map((item) => item.provider_id);

async function api(path, options = {}) {
  const res = await authedFetch(path, options);
  const payload = await res.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!res.ok || data?.error) throw new Error("Le serveur n’a pas confirmé l’opération. Réessayez.");
  return data;
}

function saveSetting(method, setting, value) {
  return api("/api/settings/workspace", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value === undefined ? { setting } : { setting, value }),
  });
}

async function loadDirectory() {
  state.directory = await loadProviderDirectory();
  for (const provider of state.directory) {
    const id = provider.provider_id;
    // La réponse contient déjà la dernière liste connue du compte.
    const saved = (provider.models || []).filter((model) => model?.id && model.type !== "text-to-image");
    if (!modelsOf(id).length && saved.length) state.catalogs[id] = saved;
  }
}

async function loadPlans() {
  const data = await api("/api/settings/workspace", { method: "GET" });
  for (const ctx of CONTEXTS) {
    const value = data?.prefs?.[`ai.${ctx.key}`]?.value;
    const plan = ctx.titles
      ? (Array.isArray(value?.models) ? value.models : []).filter((id) => typeof id === "string" && id)
        .map((model) => ({ provider: "workers", model }))
      : (Array.isArray(value?.providers) ? value.providers : []).filter((entry) => entry?.provider)
        .map((entry) => ({ ...entry }));
    if (!plan.length) continue;
    state.plans[ctx.key] = plan;
    state.customized.add(ctx.key);
  }
}

async function readCatalog(id) {
  state.loading.add(id);
  try {
    state.catalogs[id] = await loadCatalog(id);
    delete state.errors[id];
  } catch (error) {
    state.errors[id] = error?.message || "Catalogue indisponible pour le moment";
  } finally {
    state.loading.delete(id);
    updateLists(id);
  }
}

function readCatalogs(ids = activeProviders()) {
  const run = Promise.all(ids.map(readCatalog)).then(() => {
    if (state.refresh === run) state.refresh = null;
    renderAll();
  });
  state.refresh = run;
  updateLists();
  return run;
}

function defaultPlan(ctx) {
  if (ctx.titles) return [];
  const guard = ctx.key === "luma_guard";
  return (guard ? ["workers"] : ["gemini", "groq", "workers"])
    .filter((id) => modelsOf(id).length)
    .map((id) => ({
      provider: id,
      model: (guard && modelOf(id, GUARD_MODEL) || modelsOf(id)[0]).id,
      use_search: !guard && id === "gemini",
      halt_on_error: false,
      enabled: true,
    }));
}

// Les défauts dépendent des catalogues : ils ne sont figés qu'à la première
// modification, sinon une panne passagère laisserait une liste vide.
const planOf = (key) => state.plans[key] || defaultPlan(contextOf(key));
const editablePlan = (key) => (state.plans[key] ??= defaultPlan(contextOf(key)));

function changed(key) {
  state.status[key] = { text: "Modifications non enregistrées", error: false };
}

// Ce qui empêche une ligne de fonctionner, ou une chaîne vide.
function entryWarning(entry) {
  const provider = providerOf(entry.provider);
  if (!provider) return "Ce fournisseur n’existe plus. Retirez cette ligne ou changez de modèle.";
  if (provider.enabled === false) return "Ce fournisseur est désactivé : la ligne sera ignorée.";
  if (provider.provider_id !== "workers" && !provider.has_token && !provider.public_models) return "Clé API absente : ce modèle ne pourra pas répondre.";
  const known = modelsOf(entry.provider);
  if (known.length && !state.errors[entry.provider] && !state.loading.has(entry.provider) && !modelOf(entry.provider, entry.model)) {
    return `Ce modèle n’est plus dans la liste de ${label(entry.provider)}.`;
  }
  return "";
}

// ---------- Éléments ----------

function el(tag, cls = "", text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function textButton(text, action, { cls = "secondary", icon = "", disabled = false } = {}) {
  const button = el("button", `button ${cls} aip-btn`);
  button.type = "button";
  button.dataset.action = action;
  button.disabled = disabled;
  if (icon) button.innerHTML = uiIcon(icon, 16);
  button.append(el("span", "", text));
  return button;
}

function iconButton(action, title, icon, { dir, disabled = false, danger = false } = {}) {
  const button = el("button", `aip-icon-btn${danger ? " is-danger" : ""}`);
  button.type = "button";
  button.dataset.action = action;
  if (dir) button.dataset.dir = dir;
  button.title = title;
  button.setAttribute("aria-label", title);
  button.disabled = disabled;
  button.innerHTML = uiIcon(icon, 16);
  return button;
}

function fieldBlock(text, control) {
  const wrap = el("label", "aip-field");
  wrap.append(el("span", "", text), control);
  return wrap;
}

function searchInput(value) {
  const input = el("input", "field-input");
  input.type = "search";
  input.value = value;
  input.placeholder = "Nom ou identifiant";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.dataset.role = "search";
  return input;
}

function providerState(id) {
  const count = modelsOf(id).length;
  if (count) return `${count} modèle${count > 1 ? "s" : ""}`;
  if (state.loading.has(id)) return "chargement…";
  return state.errors[id] ? "indisponible" : "aucun modèle";
}

function fillProviderSelect(select, selected) {
  const wanted = activeProviders().map((id) => ({ id, text: `${label(id)} · ${providerState(id)}` }));
  const current = [...select.options].map((option) => `${option.value}|${option.textContent}`).join("\n");
  if (current !== wanted.map((item) => `${item.id}|${item.text}`).join("\n")) {
    select.replaceChildren(...wanted.map((item) => new Option(item.text, item.id)));
  }
  select.value = selected;
}

function firstProvider() {
  const ids = activeProviders();
  return ids.find((id) => modelsOf(id).length) || ids[0] || "";
}

// Liste de modèles, commune aux priorités et à la consultation des quotas.
// `mark(model)` renvoie { text, disabled, selected } pour chaque ligne.
function fillResults(box, provider, query, mark) {
  const models = modelsOf(provider);
  const error = state.errors[provider];
  const parts = [];
  if (error && !state.loading.has(provider)) {
    const alert = el("div", "aip-results-alert");
    alert.append(el("p", "", models.length ? `${error}. La dernière liste enregistrée est affichée.` : error));
    const actions = el("div", "aip-results-actions");
    actions.append(textButton("Réessayer", "retry-provider", { icon: "refresh" }));
    if (provider !== "workers" && providerOf(provider)?.has_token === false) actions.append(textButton("Ajouter la clé API", "open-keys"));
    alert.append(actions);
    parts.push(alert);
  }
  if (!models.length) {
    if (state.loading.has(provider)) parts.push(el("p", "aip-results-note", `Chargement des modèles de ${label(provider)}…`));
    else if (!error) parts.push(el("p", "aip-results-note", `${label(provider) || "Ce fournisseur"} n’a renvoyé aucun modèle compatible.`));
    box.replaceChildren(...parts);
    return;
  }
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = models.filter((model) => {
    const text = `${model.id} ${model.label || ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  if (!matches.length) parts.push(el("p", "aip-results-note", "Aucun modèle ne correspond à cette recherche."));
  const list = el("ul", "aip-models");
  for (const model of matches.slice(0, MAX_RESULTS)) {
    const { text, disabled = false, selected = false } = mark(model);
    const button = el("button", `aip-model-option${selected ? " is-selected" : ""}`);
    button.type = "button";
    button.dataset.action = "pick";
    button.dataset.model = model.id;
    button.disabled = disabled;
    if (selected) button.setAttribute("aria-current", "true");
    const copy = el("span", "aip-model-copy");
    copy.append(el("strong", "", model.label || model.id));
    const details = [model.label && model.label !== model.id ? model.id : "", model.limitSummary].filter(Boolean).join(" · ");
    if (details) copy.append(el("small", "", details));
    button.append(copy, el("span", "aip-model-action", text));
    const item = el("li");
    item.append(button);
    list.append(item);
  }
  parts.push(list);
  if (matches.length > MAX_RESULTS) {
    parts.push(el("p", "aip-results-note", `${MAX_RESULTS} modèles affichés sur ${matches.length}. Précisez la recherche pour voir les autres.`));
  }
  box.replaceChildren(...parts);
}

// ---------- Choix d'un modèle ----------

function pickerMark(key) {
  const plan = planOf(key);
  const { index, provider } = state.picker;
  const current = index === null ? null : plan[index];
  return (model) => {
    if (current?.provider === provider && current.model === model.id) return { text: "Actuel", selected: true, disabled: true };
    if (plan.some((entry) => entry.provider === provider && entry.model === model.id)) return { text: "Déjà ajouté", disabled: true };
    return { text: index === null ? "Ajouter" : "Choisir" };
  };
}

function buildPicker(ctx) {
  const { index, provider, query } = state.picker;
  const box = el("section", "aip-picker");
  box.dataset.picker = "";
  const title = index === null ? "Ajouter un modèle" : `Remplacer le modèle n° ${index + 1}`;
  box.setAttribute("aria-label", title);
  const head = el("div", "aip-picker-head");
  head.append(el("strong", "", title), iconButton("close-picker", "Fermer", "x"));

  const controls = el("div", "aip-picker-controls");
  if (!ctx.titles) {
    const select = el("select", "field-input");
    select.dataset.role = "provider";
    select.setAttribute("aria-label", "Fournisseur");
    fillProviderSelect(select, provider);
    controls.append(fieldBlock("Fournisseur", select));
  }
  controls.append(fieldBlock("Rechercher", searchInput(query)));

  const results = el("div", "aip-results");
  results.dataset.role = "results";
  fillResults(results, provider, query, pickerMark(ctx.key));

  // Reste possible même si le catalogue ne répond pas.
  const manual = el("details", "aip-manual");
  manual.open = !modelsOf(provider).length && !state.loading.has(provider);
  manual.append(el("summary", "", "Le modèle n’est pas dans la liste ?"));
  const line = el("div", "aip-manual-line");
  const input = el("input", "field-input");
  input.dataset.role = "manual";
  input.maxLength = 200;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "Identifiant exact du modèle";
  input.setAttribute("aria-label", "Identifiant exact du modèle");
  line.append(input, textButton(index === null ? "Ajouter" : "Choisir", "pick-manual"));
  manual.append(line);

  box.append(head, controls, results, manual);
  return box;
}

function openPicker(key, index) {
  const ctx = contextOf(key);
  const current = index === null ? null : planOf(key)[index];
  const provider = ctx.titles ? "workers"
    : current && activeProviders().includes(current.provider) ? current.provider : firstProvider();
  const previous = state.picker?.key;
  state.picker = { key, index, provider, query: "" };
  if (previous && previous !== key) renderCard(previous);
  const card = renderCard(key);
  const picker = card?.querySelector("[data-picker]");
  picker?.scrollIntoView({ block: "nearest" });
  picker?.querySelector('[data-role="search"]')?.focus({ preventScroll: true });
}

function closePicker(key) {
  const index = state.picker?.index;
  state.picker = null;
  refocus(key, index === null || index === undefined ? '[data-action="open-add"]' : `[data-index="${index}"] [data-action="open-change"]`);
}

async function pickModel(key, model) {
  const id = String(model || "").trim();
  if (!id || state.picker?.key !== key) return;
  const { index, provider } = state.picker;
  // Les défauts se calculent sur des catalogues complets.
  if (!state.plans[key] && state.refresh) {
    setStatus(key, "Fin du chargement des modèles…");
    await state.refresh;
    if (state.picker?.key !== key) return;
  }
  const plan = editablePlan(key);
  if (plan.some((entry, at) => at !== index && entry.provider === provider && entry.model === id)) {
    return setStatus(key, "Ce modèle est déjà dans la liste.", true);
  }
  if (index === null) {
    if (plan.length >= MAX_PLAN_ENTRIES) return setStatus(key, `Limite de ${MAX_PLAN_ENTRIES} modèles atteinte.`, true);
    plan.push({ provider, model: id, use_search: false, halt_on_error: false, enabled: true });
  } else if (plan[index]) {
    Object.assign(plan[index], { provider, model: id });
  }
  state.picker = null;
  changed(key);
  refocus(key, '[data-action="save"]');
}

// ---------- Cartes ----------

function buildRow(ctx, entry, index, plan, busy) {
  const row = el("li", `aip-row${entry.enabled === false ? " is-off" : ""}`);
  row.dataset.index = String(index);
  const name = modelLabel(entry.provider, entry.model);

  const main = el("div", "aip-main");
  const title = el("div", "aip-row-title");
  title.append(el("strong", "aip-name", name || "Aucun modèle choisi"));
  const details = [label(entry.provider), modelOf(entry.provider, entry.model)?.limitSummary].filter(Boolean).join(" · ");
  title.append(el("small", "", details));
  main.append(title);
  const warning = entryWarning(entry);
  if (warning) main.append(el("p", "aip-row-warning", warning));

  if (!ctx.titles) {
    const flags = el("div", "aip-flags");
    const flag = (text, field, checked, hint) => {
      const wrap = el("label", "aip-flag");
      wrap.title = hint;
      const input = el("input");
      input.type = "checkbox";
      input.dataset.field = field;
      input.checked = checked;
      input.disabled = busy;
      wrap.append(input, el("span", "", text));
      return wrap;
    };
    flags.append(
      flag("Actif", "enabled", entry.enabled !== false, "Décochez pour garder la ligne sans l’utiliser"),
      flag("Chercher dans mes cours", "use_search", !!entry.use_search, "Ajoute des extraits de votre espace Lumaris à la demande"),
      flag("S’arrêter en cas d’échec", "halt_on_error", !!entry.halt_on_error, "N’essaie pas les modèles suivants si celui-ci échoue"),
    );
    main.append(flags);
  }

  const tools = el("div", "aip-tools");
  tools.append(
    iconButton("move", `Monter ${name}`, "chevron-up", { dir: "-1", disabled: busy || index === 0 }),
    iconButton("move", `Descendre ${name}`, "chevron-down", { dir: "1", disabled: busy || index === plan.length - 1 }),
    textButton("Changer", "open-change", { disabled: busy }),
    iconButton("remove", `Retirer ${name}`, "trash", { disabled: busy, danger: true }),
  );
  const position = el("span", "aip-pos", String(index + 1));
  position.setAttribute("aria-hidden", "true");
  row.append(position, main, tools);
  return row;
}

function buildCard(ctx) {
  const { key } = ctx;
  const busy = state.busy.has(key);
  const plan = planOf(key);
  const custom = state.customized.has(key);

  const card = el("details", "settings-panel bento-block aip-card");
  card.dataset.ctx = key;
  card.open = state.expanded.has(key);
  card.addEventListener("toggle", () => {
    if (card.open) state.expanded.add(key);
    else state.expanded.delete(key);
  });

  const summary = el("summary", "aip-card-summary");
  const head = el("div", "aip-card-head");
  head.append(el("h4", "aip-card-title", ctx.label), el("span", `aip-badge${custom ? " is-custom" : ""}`, custom ? "Personnalisé" : "Par défaut"));
  const first = plan.find((entry) => entry.enabled !== false);
  const preview = first ? `${modelLabel(first.provider, first.model)}${plan.length > 1 ? ` + ${plan.length - 1}` : ""}`
    : ctx.titles ? "Llama 3.2 3B" : state.refresh ? "Chargement…" : "Aucun modèle";
  const arrow = el("span", "aip-disclosure");
  arrow.setAttribute("aria-hidden", "true");
  arrow.innerHTML = uiIcon("chevron-down", 16);
  summary.append(head, el("span", "aip-summary-preview", preview), arrow);

  const body = el("div", "aip-card-body");
  body.append(el("p", "aip-card-hint", `${ctx.hint} Le premier modèle est essayé d’abord, puis les suivants en cas d’échec.`));
  if (plan.length) {
    const list = el("ol", "aip-list");
    list.setAttribute("aria-label", `Ordre des modèles : ${ctx.label}`);
    plan.forEach((entry, index) => list.append(buildRow(ctx, entry, index, plan, busy)));
    body.append(list);
  } else {
    body.append(el("p", "aip-empty", ctx.titles ? "Aucun modèle choisi : le modèle par défaut est utilisé."
      : state.refresh ? "Chargement des modèles…" : "Aucun modèle pour le moment. Ajoutez-en un ci-dessous."));
  }

  if (state.picker?.key === key) body.append(buildPicker(ctx));
  else if (plan.length >= MAX_PLAN_ENTRIES) body.append(el("p", "aip-empty", `Limite de ${MAX_PLAN_ENTRIES} modèles atteinte. Retirez-en un pour en ajouter un autre.`));
  else body.append(textButton("Ajouter un modèle", "open-add", { cls: "secondary aip-add-btn", icon: "plus", disabled: busy }));

  const foot = el("div", "aip-foot");
  const info = state.status[key];
  const status = el("span", `aip-status${info?.error ? " is-error" : ""}`, info?.text || "");
  status.setAttribute("role", "status");
  foot.append(
    textButton(busy ? "Enregistrement…" : "Enregistrer", "save", { cls: "primary", disabled: busy }),
    textButton("Revenir aux défauts", "reset", { disabled: busy || (!custom && !state.plans[key]) }),
    status,
  );
  body.append(foot);
  card.append(summary, body);
  return card;
}

// Remplace la carte sans perdre une saisie en cours.
function renderCard(key) {
  const ctx = contextOf(key);
  const current = root?.querySelector(`[data-ctx="${key}"]`);
  if (!ctx || !current) return null;
  if (current.open) state.expanded.add(key);
  else state.expanded.delete(key);
  const active = current.contains(document.activeElement) ? document.activeElement : null;
  const role = ["search", "manual"].includes(active?.dataset?.role) ? active.dataset.role : "";
  const manual = current.querySelector('[data-role="manual"]')?.value || "";
  const manualOpen = !!current.querySelector(".aip-manual")?.open;
  const next = buildCard(ctx);
  current.replaceWith(next);
  if (manual) {
    const input = next.querySelector('[data-role="manual"]');
    if (input) input.value = manual;
    const box = next.querySelector(".aip-manual");
    if (box && manualOpen) box.open = true;
  }
  if (role) next.querySelector(`[data-role="${role}"]`)?.focus({ preventScroll: true });
  return next;
}

function refocus(key, selector) {
  const card = renderCard(key);
  const target = card?.querySelector(`${selector}:not([disabled])`) || card?.querySelector('[data-action="save"]:not([disabled])');
  target?.focus({ preventScroll: true });
}

function setStatus(key, text, error = false) {
  state.status[key] = { text, error };
  const node = root?.querySelector(`[data-ctx="${key}"] .aip-status`);
  if (!node) return;
  node.textContent = text;
  node.classList.toggle("is-error", error);
}

function renderAll() {
  if (!root || !ready) return;
  if (root.querySelector("[data-ctx]")) CONTEXTS.forEach((ctx) => renderCard(ctx.key));
  else root.replaceChildren(...CONTEXTS.map(buildCard));
  updateLists();
}

// Met à jour les listes ouvertes sans reconstruire les champs autour. Avec
// `only`, la liste affichée n'est redessinée que pour ce fournisseur : la
// réponse d'un autre ne doit pas interrompre un clic.
function updateLists(only = "") {
  if (root && state.picker) {
    const picker = root.querySelector("[data-picker]");
    if (picker) {
      const select = picker.querySelector('[data-role="provider"]');
      if (select) fillProviderSelect(select, state.picker.provider);
      if (!only || only === state.picker.provider) {
        fillResults(picker.querySelector('[data-role="results"]'), state.picker.provider, state.picker.query, pickerMark(state.picker.key));
      }
    }
  }
  updateCatalog(only);
}

// ---------- Modèles et quotas (consultation seule) ----------

function buildCatalog() {
  const controls = el("div", "aip-picker-controls");
  const select = el("select", "field-input");
  select.dataset.role = "provider";
  select.setAttribute("aria-label", "Fournisseur");
  controls.append(fieldBlock("Fournisseur", select), fieldBlock("Rechercher", searchInput("")));
  const results = el("div", "aip-results");
  results.dataset.role = "results";
  const quota = el("div", "model-quota");
  quota.dataset.role = "quota";
  quota.setAttribute("role", "status");
  const refresh = textButton("Actualiser tous les modèles", "refresh-all", { icon: "refresh" });
  catalogRoot.replaceChildren(controls, results, quota, refresh);
}

function updateCatalog(only = "") {
  const results = catalogRoot?.querySelector('[data-role="results"]');
  if (!results) return;
  const view = state.catalog;
  if (!activeProviders().includes(view.provider)) view.provider = firstProvider();
  fillProviderSelect(catalogRoot.querySelector('[data-role="provider"]'), view.provider);
  if (!only || only === view.provider) fillResults(results, view.provider, view.query, (model) => model.id === view.model
    ? { text: "Affiché", selected: true } : { text: "Voir les quotas" });
  const refresh = catalogRoot.querySelector('[data-action="refresh-all"]');
  refresh.disabled = !!state.refresh;
  refresh.querySelector("span").textContent = state.refresh ? "Actualisation…" : "Actualiser tous les modèles";
}

function showCatalogModel(id) {
  const view = state.catalog;
  view.model = id;
  const quota = catalogRoot.querySelector('[data-role="quota"]');
  const scroll = catalogRoot.querySelector(".aip-models")?.scrollTop || 0;
  updateCatalog();
  const list = catalogRoot.querySelector(".aip-models");
  if (list) list.scrollTop = scroll;
  if (id) list?.querySelector(".is-selected")?.focus({ preventScroll: true });
  showQuota(quota, view.provider, modelOf(view.provider, id));
}

function onCatalogEvent(event) {
  const view = state.catalog;
  if (event.type === "click") {
    const button = event.target.closest("[data-action]");
    if (!button || button.disabled) return;
    if (button.dataset.action === "pick") showCatalogModel(button.dataset.model);
    else if (button.dataset.action === "retry-provider") readCatalogs([view.provider]);
    else if (button.dataset.action === "refresh-all") refreshCatalogs();
    else if (button.dataset.action === "open-keys") openKeys();
    return;
  }
  const role = event.target.dataset?.role;
  if (event.type === "input" && role === "search") {
    view.query = event.target.value;
    updateCatalog();
  } else if (event.type === "change" && role === "provider") {
    view.provider = event.target.value;
    view.query = "";
    catalogRoot.querySelector('[data-role="search"]').value = "";
    showCatalogModel("");
  }
}

function openKeys() {
  document.querySelector('.settings-nav[data-subtarget="ai-credentials"]')?.click();
}

// ---------- Actions ----------

async function save(key) {
  const ctx = contextOf(key);
  const plan = planOf(key);
  // Une liste vide revient aux défauts du compte.
  if (!plan.length) return reset(key);
  if (plan.some((entry) => !entry.model)) return setStatus(key, "Choisissez un modèle pour chaque ligne, ou retirez les lignes vides.", true);
  const value = ctx.titles ? { models: plan.map((entry) => entry.model) } : {
    providers: plan.map((entry) => ({
      provider: entry.provider,
      model: entry.model,
      use_search: !!entry.use_search,
      halt_on_error: !!entry.halt_on_error,
      enabled: entry.enabled !== false,
    })),
  };
  state.picker = state.picker?.key === key ? null : state.picker;
  state.busy.add(key);
  setStatus(key, "");
  renderCard(key);
  try {
    await saveSetting("PUT", `ai.${key}`, value);
    state.plans[key] = plan;
    state.customized.add(key);
    state.status[key] = { text: "Enregistré", error: false };
  } catch (error) {
    state.status[key] = { text: `Échec de l’enregistrement. ${error.message}`, error: true };
  } finally {
    state.busy.delete(key);
    refocus(key, '[data-action="save"]');
  }
}

async function reset(key) {
  state.picker = state.picker?.key === key ? null : state.picker;
  state.busy.add(key);
  renderCard(key);
  try {
    if (state.customized.has(key)) await saveSetting("DELETE", `ai.${key}`);
    delete state.plans[key];
    state.customized.delete(key);
    state.status[key] = { text: "Réglages par défaut rétablis", error: false };
  } catch (error) {
    state.status[key] = { text: `Échec. ${error.message}`, error: true };
  } finally {
    state.busy.delete(key);
    refocus(key, '[data-action="open-add"]');
  }
}

function onClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button || !root.contains(button) || button.disabled) return;
  const { action } = button.dataset;
  if (action === "retry-init") return void initAiPrefs();
  if (action === "open-keys") return openKeys();
  if (action === "retry-provider") return void readCatalogs([state.picker?.provider].filter(Boolean));
  const key = button.closest("[data-ctx]")?.dataset.ctx;
  if (!key) return;
  const index = Number(button.closest("[data-index]")?.dataset.index);

  switch (action) {
    case "open-add": openPicker(key, null); break;
    case "open-change": openPicker(key, index); break;
    case "close-picker": closePicker(key); break;
    case "pick": pickModel(key, button.dataset.model); break;
    case "pick-manual": pickModel(key, button.closest("[data-picker]").querySelector('[data-role="manual"]').value); break;
    case "move": {
      const plan = editablePlan(key);
      const target = index + Number(button.dataset.dir);
      if (!plan[index] || !plan[target]) return;
      [plan[index], plan[target]] = [plan[target], plan[index]];
      if (state.picker?.key === key) state.picker = null;
      changed(key);
      refocus(key, `[data-index="${target}"] [data-action="move"][data-dir="${button.dataset.dir}"]`);
      break;
    }
    case "remove":
      editablePlan(key).splice(index, 1);
      if (state.picker?.key === key) state.picker = null;
      changed(key);
      refocus(key, '[data-action="open-add"]');
      break;
    case "save": save(key); break;
    case "reset": reset(key); break;
  }
}

function onInput(event) {
  if (event.target.dataset?.role !== "search" || !state.picker) return;
  state.picker.query = event.target.value;
  updateLists();
}

function onChange(event) {
  const input = event.target;
  const key = input.closest("[data-ctx]")?.dataset.ctx;
  if (!key) return;
  if (input.dataset.role === "provider" && state.picker) {
    state.picker.provider = input.value;
    state.picker.query = "";
    renderCard(key)?.querySelector('[data-role="search"]')?.focus({ preventScroll: true });
    return;
  }
  const { field } = input.dataset;
  if (!field) return;
  const entry = editablePlan(key)[Number(input.closest("[data-index]")?.dataset.index)];
  if (!entry) return;
  entry[field] = input.checked;
  if (field === "enabled") input.closest(".aip-row").classList.toggle("is-off", !input.checked);
  changed(key);
  setStatus(key, state.status[key].text);
}

function onKeydown(event) {
  const role = event.target.dataset?.role;
  const key = event.target.closest?.("[data-ctx]")?.dataset.ctx;
  if (!key || !role) return;
  if (event.key === "Enter" && role === "manual") {
    event.preventDefault();
    pickModel(key, event.target.value);
  } else if (event.key === "Escape" && role === "search" && !event.target.value) {
    closePicker(key);
  }
}

function renderFailure(message) {
  const box = el("div", "aip-results-alert");
  box.append(el("p", "", message), textButton("Réessayer", "retry-init", { icon: "refresh" }));
  root.replaceChildren(box);
  catalogRoot?.replaceChildren(el("p", "state-msg", message));
}

export async function initAiPrefs() {
  root = document.getElementById("aiPrefsRoot");
  if (!root) return;
  catalogRoot = document.getElementById("aiCatalogRoot");
  if (!root.dataset.wired) {
    root.dataset.wired = "true";
    root.addEventListener("click", onClick);
    root.addEventListener("input", onInput);
    root.addEventListener("change", onChange);
    root.addEventListener("keydown", onKeydown);
    for (const type of ["click", "input", "change"]) catalogRoot?.addEventListener(type, onCatalogEvent);
  }
  root.replaceChildren(el("p", "state-msg", "Chargement des modèles…"));
  try {
    await Promise.all([loadDirectory(), loadPlans()]);
  } catch {
    renderFailure("Les préférences IA n’ont pas pu être chargées.");
    return;
  }
  ready = true;
  if (catalogRoot) buildCatalog();
  const reading = readCatalogs();
  renderAll();
  await reading;
}

export async function refreshCatalogs() {
  if (!root || !ready) return;
  try { await loadDirectory(); } catch { /* La liste actuelle reste utilisable. */ }
  await readCatalogs();
}
