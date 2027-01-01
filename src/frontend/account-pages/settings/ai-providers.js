import { authedFetch } from "/lib/auth.js";
import { loadCatalog } from "/lib/ai-models.js";

const DEFAULT_FORMAT = {
  protocol: "openai_chat", path: "/chat/completions",
  headers: { "Content-Type": "application/json", Authorization: "Bearer {{token}}" },
  body: { model: "{{model}}", messages: [{ role: "system", content: "{{system}}" }, { role: "user", content: "{{prompt}}" }], max_tokens: "{{max_tokens}}" },
  response_path: "choices.0.message.content", models_path: "data", model_id_path: "id", model_name_path: "name",
};

let root, providers = [], reviewerModels = [];
const state = { token: "", draft: null, targetId: "", models: [], selectedTestModel: "", reviewerKey: "", diagnostic: "", suggestion: null, busy: false, status: "" };

function node(tag, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}
function field(label, key, value, type = "text", placeholder = "") {
  const wrap = node("label", "aip-admin-field");
  wrap.append(node("span", "", label));
  const input = document.createElement(type === "textarea" ? "textarea" : "input");
  input.className = "field-input";
  input.dataset.providerField = key;
  if (type !== "textarea") input.type = type;
  else input.rows = 13;
  input.value = type === "textarea" ? (typeof value === "string" ? value : JSON.stringify(value ?? {}, null, 2)) : (value ?? "");
  input.placeholder = placeholder;
  wrap.append(input);
  return wrap;
}

async function request(path, method = "GET", body, allowError = false) {
  const response = await authedFetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!response.ok || (data?.error && !allowError)) {
    const error = new Error(data?.error || `Erreur HTTP ${response.status}`);
    error.data = data;
    throw error;
  }
  return data;
}

async function loadProviders() {
  const data = await request("/api/settings/ai-providers");
  providers = data.providers || [];
  render();
}

function getReviewer() {
  const select = root.querySelector("[data-reviewer]");
  if (!select?.value) return null;
  state.reviewerKey = select.value;
  const [provider, ...rest] = select.value.split(":");
  return { provider, model: rest.join(":") };
}

function currentDraft() {
  const draft = { ...(state.draft || {}) };
  for (const input of root.querySelectorAll("[data-provider-field]")) {
    const key = input.dataset.providerField;
    if (key === "request_format") {
      try { draft[key] = JSON.parse(input.value); }
      catch { throw new Error("Le format de requête doit être un JSON valide."); }
    } else if (input.type === "checkbox") draft[key] = input.checked;
    else draft[key] = input.value.trim();
  }
  return draft;
}

function status(text, error = false) {
  state.status = text;
  const target = root?.querySelector("[data-provider-status]");
  if (target) {
    target.textContent = text;
    target.classList.toggle("is-error", error);
  }
}

function renderList() {
  const list = root.querySelector("[data-provider-list]");
  list.replaceChildren();
  for (const provider of providers) {
    if (provider.provider_id === "workers") continue;
    const card = node("article", "aip-provider-card");
    const head = node("div", "aip-provider-card-head");
    const info = node("div");
    info.append(node("strong", "", provider.name), node("small", "", `${provider.provider_id} · ${provider.enabled ? "activé" : "désactivé"} · ${provider.models?.length || 0} modèle(s) en cache${provider.has_token ? " · clé configurée" : provider.public_models ? " · sans clé" : " · clé absente"}`));
    const badge = node("span", `aip-provider-badge${provider.cloudflare_managed ? " is-locked" : ""}`, provider.cloudflare_managed ? "Géré par Cloudflare" : provider.is_builtin ? "Intégré" : "Personnalisé");
    head.append(info, badge);
    const details = node("p", "", `${provider.provider_url || "Endpoint Cloudflare"}${provider.supports_reasoning ? " · raisonnement" : ""}${provider.supports_web_search ? " · recherche web" : ""}`);
    const actions = node("div", "aip-provider-actions");
    if (!provider.cloudflare_managed) {
      actions.append(button("Configurer", "edit", provider.provider_id));
      actions.append(button("Rétablir les défauts", "reset", provider.provider_id, !provider.default_parameters));
      if (!provider.is_builtin) actions.append(button("Supprimer", "delete", provider.provider_id, false, true));
    } else {
      actions.append(node("small", "aip-provider-locked-copy", "Le routage et les paramètres sont pilotés par AI Gateway."));
    }
    card.append(head, details, actions);
    list.append(card);
  }
}

function button(text, action, id = "", disabled = false, danger = false) {
  const element = node("button", `button ${danger ? "secondary" : "secondary"}`, text);
  element.type = "button";
  element.dataset.providerAction = action;
  if (id) element.dataset.providerId = id;
  element.disabled = disabled;
  if (danger) element.classList.add("is-danger");
  return element;
}

function renderForm() {
  const panel = root.querySelector("[data-provider-form]");
  panel.replaceChildren();
  if (!state.draft) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  const draft = state.draft;
  const heading = node("h4", "", state.targetId ? `Configurer ${draft.name}` : "Ajouter un fournisseur");
  const explainer = node("p", "aip-admin-note", "Réglages avancés, déconseillés si le fournisseur fonctionne déjà. L’identifiant reste interne. Les clés ne sont jamais relues dans l’interface.");
  const grid = node("div", "aip-admin-grid");
  grid.append(
    field("Nom affiché", "name", draft.name),
    field("URL de base du fournisseur", "provider_url", draft.provider_url, "url", "https://api.example.com/v1"),
    field("URL de liste des modèles", "models_url", draft.models_url, "url", "L’IA peut la rechercher"),
    field("URL des quotas/crédits (facultative)", "quota_url", draft.quota_url, "url"),
  );
  const checkboxes = node("div", "aip-admin-checks");
  for (const [key, text] of [["supports_reasoning", "Prend en charge le raisonnement"], ["supports_web_search", "Prend en charge la recherche web"], ["public_models", "Catalogue et appels accessibles sans clé"], ["enabled", "Activer après un test réussi"]]) {
    const label = node("label", "aip-admin-check");
    const input = document.createElement("input"); input.type = "checkbox"; input.checked = !!draft[key]; input.dataset.providerField = key;
    label.append(input, node("span", "", text)); checkboxes.append(label);
  }
  const format = field("Format de requête API (JSON)", "request_format", draft.request_format || DEFAULT_FORMAT, "textarea");
  const keyInput = field("Clé API (vide = conserver la clé existante)", "token", state.token, "password", state.targetId ? "Clé enregistrée, saisir seulement pour la remplacer" : "Clé du fournisseur");
  keyInput.querySelector("input").autocomplete = "new-password";
  if (state.targetId === "gemini") {
    keyInput.append(node("small", "aip-admin-note", "Si une clé est enregistrée ici, elle est prioritaire sur le secret serveur GEMINI_API_TOKEN."));
  }
  const review = node("label", "aip-admin-field"); review.append(node("span", "", "Modèle IA qui complète et vérifie cette configuration"));
  const select = document.createElement("select"); select.className = "field-input"; select.dataset.reviewer = "";
  select.append(new Option("Choisir un modèle IA fonctionnel…", ""));
  for (const item of reviewerModels) select.append(new Option(`${item.brand} · ${item.name}`, `${item.provider}:${item.nativeId}`));
  select.value = state.reviewerKey;
  review.append(select);
  const modelWrap = node("label", "aip-admin-field"); modelWrap.append(node("span", "", "Modèle utilisé pour le test"));
  const modelSelect = document.createElement("select"); modelSelect.className = "field-input"; modelSelect.dataset.testModel = "";
  modelSelect.append(new Option(state.models.length ? "Choisir le modèle de test…" : "Le test découvrira le premier modèle", ""));
  for (const model of state.models) modelSelect.append(new Option(model.label || model.id, model.id));
  modelSelect.value = state.selectedTestModel;
  modelWrap.append(modelSelect);
  const actions = node("div", "aip-provider-form-actions");
  const assist = button("✨ Compléter toute la configuration avec l’IA", "assist");
  assist.classList.add("aip-provider-assist");
  actions.append(assist, button("Tester l’API", "test"), button("Enregistrer après test réussi", "save"), button("Annuler", "cancel"));
  if (state.suggestion) actions.append(button("Appliquer la correction proposée", "apply-suggestion"));
  const liveStatus = node("p", "aip-provider-status", state.status); liveStatus.dataset.providerStatus = "";
  const assistNote = node("p", "aip-admin-assist-note", "L’IA recherche et complète le nom, les URL du fournisseur, des modèles et des quotas, les capacités et le format complet des requêtes. La clé API reste à saisir manuellement.");
  panel.append(heading, explainer, grid, checkboxes, format, keyInput, review, modelWrap, assistNote, actions, liveStatus);
}

function render() {
  if (!root) return;
  renderList();
  renderForm();
}

async function ensureReviewerModels() {
  if (reviewerModels.length) return;
  const candidates = providers.filter((provider) => provider.enabled && (provider.has_token || provider.public_models));
  const catalogs = await Promise.all(candidates.map(async (provider) => {
    try { return (await loadCatalog(provider.provider_id)).map((model) => ({
      ...model, provider: provider.provider_id, brand: provider.name, nativeId: model.id,
      name: model.label || model.id,
    })); } catch { return []; }
  }));
  reviewerModels = catalogs.flat().filter((model) => model.type !== "text-to-image");
}

async function openForm(id = "") {
  const provider = providers.find((item) => item.provider_id === id);
  state.targetId = id;
  state.draft = provider ? {
    name: provider.name, provider_url: provider.provider_url, models_url: provider.models_url, quota_url: provider.quota_url,
    supports_reasoning: provider.supports_reasoning, supports_web_search: provider.supports_web_search,
    public_models: provider.public_models, enabled: provider.enabled, request_format: provider.request_format,
  } : { name: "", provider_url: "", models_url: "", quota_url: "", supports_reasoning: false, supports_web_search: false, public_models: false, enabled: true, request_format: DEFAULT_FORMAT };
  state.models = provider?.models || [];
  state.suggestion = null; state.status = ""; state.reviewerKey = ""; state.selectedTestModel = ""; state.token = "";
  // Show the form at once: reading every catalog can take several seconds.
  renderForm();
  root.querySelector("[data-provider-form]")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  await ensureReviewerModels();
  const select = root.querySelector("[data-reviewer]");
  if (select?.options.length === 1) {
    select.append(...reviewerModels.map((item) => new Option(`${item.brand} · ${item.name}`, `${item.provider}:${item.nativeId}`)));
  }
}

// Keep what was typed: the form is rebuilt after each test.
function keepDraft(draft) {
  const { token = "", ...fields } = draft;
  state.draft = fields;
  state.token = token;
}

function closeForm() {
  state.draft = null; state.targetId = ""; state.status = ""; state.token = "";
}

// The priorities screen uses the same providers.
function refreshPriorities() {
  import("./ai-prefs.js").then((module) => module.refreshCatalogs()).catch(() => undefined);
}

async function handleAction(button) {
  const action = button.dataset.providerAction, id = button.dataset.providerId || "";
  if (action === "add") return openForm();
  if (action === "edit") return openForm(id);
  if (action === "cancel") { closeForm(); return renderForm(); }
  if (action === "reset") {
    button.disabled = true;
    try { await request(`/api/settings/ai-providers/reset/${encodeURIComponent(id)}`, "POST", {}); await loadProviders(); }
    catch (error) { alert(error.message); }
    return;
  }
  if (action === "delete") {
    if (!confirm("Supprimer ce fournisseur et sa clé chiffrée ? Les priorités qui l’utilisent devront être modifiées.")) return;
    try { await request(`/api/settings/ai-providers/delete/${encodeURIComponent(id)}`, "POST", {}); await loadProviders(); refreshPriorities(); }
    catch (error) { alert(error.message); }
    return;
  }
  if (action === "apply-suggestion") {
    if (!state.suggestion) return;
    try { keepDraft({ ...currentDraft(), ...state.suggestion }); }
    catch (error) { return status(error.message, true); }
    state.suggestion = null; state.status = "Suggestion appliquée. Vérifiez les champs avant le test."; renderForm();
    return;
  }
  let draft;
  try { draft = currentDraft(); }
  catch (error) { return status(error.message, true); }
  keepDraft(draft);
  draft = state.draft;
  const { token } = state;
  const reviewer = getReviewer();
  state.busy = true;
  for (const item of root.querySelectorAll("button")) item.disabled = true;
  try {
    if (action === "assist") {
      if (!reviewer) throw new Error("Choisissez un modèle IA fonctionnel pour l’assistance.");
      const result = await request("/api/settings/ai-providers/assist", "POST", { mode: "complete", draft, reviewer, search: true });
      state.suggestion = result.suggestion;
      status(`${result.explanation || "Configuration proposée."} Vérifiez les URL et le format avant de l’appliquer.`);
      renderForm();
    } else if (action === "test") {
      const result = await request(`/api/settings/ai-providers/test${state.targetId ? "/" + encodeURIComponent(state.targetId) : ""}`, "POST", {
        draft, token, model: root.querySelector("[data-test-model]")?.value || "", reviewer,
      }, true);
      state.models = result.models || [];
      state.selectedTestModel = result.model || state.selectedTestModel;
      if (result.repair?.suggestion) state.suggestion = result.repair.suggestion;
      status(result.ok ? `Test réussi : réponse exacte « ok » · ${result.model}` : `${result.error}${result.repair?.suggestion ? " Une correction IA est proposée ci-dessous." : ""}`, !result.ok);
      renderForm();
    } else if (action === "save") {
      const result = await request(`/api/settings/ai-providers/save${state.targetId ? "/" + encodeURIComponent(state.targetId) : ""}`, "POST", {
        draft, token, model: root.querySelector("[data-test-model]")?.value || state.selectedTestModel, reviewer,
      });
      closeForm();
      await loadProviders();
      refreshPriorities();
      status(result.active === false ? "Fournisseur désactivé." : "Fournisseur enregistré et test exact validé.");
    }
  } catch (error) {
    state.suggestion = error?.data?.repair?.suggestion || error?.repair?.suggestion || state.suggestion;
    status(error.message || String(error), true);
  } finally {
    state.busy = false;
    // Every button was disabled during the request, including "Ajouter".
    renderList();
    renderForm();
    const add = root.querySelector('[data-provider-action="add"]');
    if (add) add.disabled = false;
  }
}

export async function initAIProviders() {
  root = document.getElementById("aiProvidersRoot");
  if (!root) return;
  root.addEventListener("click", (event) => {
    const button = event.target.closest("[data-provider-action]");
    if (button && root.contains(button)) handleAction(button);
  });
  root.addEventListener("change", (event) => {
    if (event.target.matches("[data-test-model]")) state.selectedTestModel = event.target.value;
  });
  const add = button("Ajouter un fournisseur API", "add");
  add.classList.add("aip-provider-add");
  const list = node("div", "aip-provider-list"); list.dataset.providerList = "";
  const form = node("section", "aip-provider-form"); form.dataset.providerForm = ""; form.hidden = true;
  const globalStatus = node("p", "aip-provider-status", ""); globalStatus.dataset.providerStatus = "";
  root.replaceChildren(add, list, form, globalStatus);
  try {
    await loadProviders();
  } catch (error) { root.replaceChildren(node("p", "state-msg", `Fournisseurs indisponibles : ${error.message}`)); }
}
