import { authedFetch } from "/lib/auth.js";

const SERVICE_CARDS = [
  { id: "main", title: "Serveur principal", detail: "API du compte, espace de travail et fonctions partagées.", workers: ["main-client-worker"], actions: ["main"] },
  { id: "account", title: "Connexion & sessions", detail: "Connexion, sessions actives et authentification des appareils.", workers: ["authentication-client-worker"], actions: ["account"] },
  { id: "vocal", title: "Assistant vocal Luma", detail: "Service vocal, commandes et mémoire de Luma.", workers: ["luma-client-worker"], actions: ["vocal"] },
  { id: "ai", title: "Intelligence artificielle", detail: "Moteur IA, passerelles et index vectoriels requis.", workers: ["ai-client-worker"], actions: ["gateway", "ai"] },
  { id: "school", title: "ÉcoleDirecte & automatisations", detail: "Import scolaire et tâches planifiées associées.", workers: ["ed-client-worker", "crons-client-worker"], actions: ["school", "automation"] },
  { id: "files", title: "Fichiers Lumaris", detail: "Stockage MEGA et services de fichiers du compte.", workers: ["mega-client-worker"], actions: ["files"] },
  { id: "quiz", title: "LumaQuiz", detail: "Parties, participants invités et synchronisation des quiz.", workers: ["lumaquiz-client-worker"], actions: ["quiz"] },
  { id: "database", title: "Données Lumaris", detail: "Vérifie puis met à jour les schémas des bases du compte.", actions: ["database"] },
];

// Worker deploys only, one HTTP call per worker so each deploy runs in its
// own updater invocation (fresh CPU budget). Order follows the updater's
// CONFIGURATION: the updater goes first so later deploys use its latest logic.
const ALL_WORKER_ACTIONS = ["updater", "school", "files", "account", "automation", "ai", "vocal", "main", "quiz"];

const ACTION_LABELS = {
  updater: "Gestionnaire de déploiement",
  gateway: "Préparation des connexions IA",
  main: "Serveur principal",
  account: "Connexion & sessions",
  vocal: "Assistant vocal Luma",
  ai: "Moteur d’intelligence artificielle",
  school: "Service ÉcoleDirecte",
  automation: "Automatisations planifiées",
  files: "Service de fichiers",
  quiz: "Service LumaQuiz",
  database: "Schéma des données",
  all: "Mise à jour complète de Lumaris",
};

const SAFE_ERROR_MESSAGES = {
  cloudflare_token_missing: "Le gestionnaire de déploiement n’a pas de jeton Cloudflare configuré.",
  cloudflare_account_missing: "Le gestionnaire de déploiement n’a pas d’identifiant de compte Cloudflare configuré.",
  cloudflare_access_denied: "Cloudflare a refusé l’action : vérifiez les droits du jeton de déploiement.",
  updater_route_unavailable: "La route interne du gestionnaire de déploiement est indisponible.",
  worker_not_configured: "Ce service n’est pas déclaré dans le catalogue de déploiement.",
  worker_source_unavailable: "Le dépôt source d’un service est indisponible.",
  updater_unavailable: "Le gestionnaire de déploiement n’est pas relié à ce serveur.",
  updater_unreachable: "La liaison entre le serveur principal et le gestionnaire de déploiement n’a pas répondu.",
  step_failed: "Une étape a échoué. Relancez le diagnostic pour voir l’état des services.",
};

const $ = (selector, root = document) => root.querySelector(selector);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

// Never show a technical code or a raw server answer.
function readable(error, fallback) {
  const message = String(error?.message || "");
  if (SAFE_ERROR_MESSAGES[message]) return SAFE_ERROR_MESSAGES[message];
  return !message || /^[a-z0-9_]+$/.test(message) || /failed to fetch|networkerror|load failed/i.test(message)
    ? fallback : message;
}

async function request(path, init = {}) {
  const response = await authedFetch(path, init);
  const json = await response.json().catch(() => ({}));
  const data = json?.resp ?? json;
  if (!response.ok || data?.error) {
    throw new Error(data?.error || findActionError(data?.result) || "");
  }
  return data;
}

function entries(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.result)) return value.result;
  if (Array.isArray(value?.result?.result)) return value.result.result;
  if (Array.isArray(value?.items)) return value.items;
  return [];
}

function findActionError(value, depth = 0) {
  if (depth > 5 || value == null) return "";
  if (typeof value === "string") return "";
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findActionError(item, depth + 1);
      if (found) return found;
    }
    return "";
  }
  if (typeof value !== "object") return "";
  if (typeof value.error === "string" && value.error) return value.error;
  if (value.status === "error") return String(value.message || "Une étape a échoué.");
  if (Array.isArray(value.errors) && value.errors.length) return value.errors.map(String).join(" · ");
  for (const key of ["result", "workers", "storage", "ai_gateways"]) {
    const found = findActionError(value[key], depth + 1);
    if (found) return found;
  }
  if (value.completed === false) return "Le gestionnaire signale une mise à jour incomplète.";
  return "";
}

// Résumé affiché sur la carte une fois l'action confirmée par le serveur.
function actionSummary(action, report) {
  if (action !== "database") return "Mise à jour terminée";
  const changes = ["databases_created", "tables_created", "tables_renamed", "tables_replaced", "columns_added", "indexes_created", "rows_inserted", "rows_updated"]
    .reduce((count, key) => count + (Array.isArray(report?.[key]) ? report[key].length : 0), 0);
  return changes ? `Bases mises à jour · ${changes} changement(s)` : "Bases à jour · rien à modifier";
}

function setDiagnosticStatus(message, state = "neutral") {
  const node = $("#serverDiagnosticsStatus");
  if (!node) return;
  node.textContent = message;
  node.dataset.state = state;
}

function startProgress(label, count = "") {
  const wrap = $("#serverProgressWrap");
  const track = $("#serverProgressTrack");
  const active = $("#serverProgressActive");
  const fill = $("#serverProgressFill");
  if (!wrap || !track || !fill || !active) return;
  wrap.hidden = false;
  $("#serverProgressLabel").textContent = label;
  $("#serverProgressCount").textContent = count;
  track.classList.add("is-indeterminate");
  track.setAttribute("aria-valuetext", label);
  track.setAttribute("aria-valuenow", "0");
  fill.style.width = "0%";
  active.hidden = false;
}

function progressStep(index, total, label, complete = false) {
  const track = $("#serverProgressTrack");
  const fill = $("#serverProgressFill");
  const active = $("#serverProgressActive");
  const count = $("#serverProgressCount");
  const value = Math.round(((index + (complete ? 1 : 0)) / total) * 100);
  $("#serverProgressLabel").textContent = label;
  count.textContent = `${complete ? index + 1 : index + 1} / ${total}`;
  track.classList.remove("is-indeterminate");
  track.setAttribute("aria-valuenow", String(value));
  track.setAttribute("aria-valuetext", `${label} — étape ${index + 1} sur ${total}`);
  fill.style.width = `${value}%`;
  if (complete || index + 1 >= total) {
    active.hidden = true;
    return;
  }
  active.hidden = false;
  active.style.left = `${value}%`;
  active.style.width = `${Math.max(100 / total, 8)}%`;
}

function finishProgress(success, label) {
  const track = $("#serverProgressTrack");
  const fill = $("#serverProgressFill");
  const active = $("#serverProgressActive");
  if (!track || !fill || !active) return;
  track.classList.remove("is-indeterminate");
  active.hidden = true;
  if (success) {
    fill.style.width = "100%";
    track.setAttribute("aria-valuenow", "100");
  }
  track.setAttribute("aria-valuetext", label);
}

function updateButtons(disabled) {
  document.querySelectorAll("[data-server-service], #serverDiagnoseButton, #serverUpdateAllButton, #serverUpdateWorkersButton")
    .forEach((button) => { button.disabled = disabled; });
}

function renderServiceCards() {
  const root = $("#serverServiceGrid");
  if (!root || root.dataset.ready === "true") return;
  root.dataset.ready = "true";
  for (const service of SERVICE_CARDS) {
    const card = el("article", "server-service-card bento-block");
    card.dataset.serverCard = service.id;
    const head = el("div", "server-service-head");
    head.append(el("span", "server-service-dot", ""), el("span", "server-service-state", "Diagnostic non lancé"));
    card.append(head, el("h4", "server-service-title", service.title), el("p", "server-service-detail", service.detail));
    if (service.id === "ai") {
      card.append(el("p", "server-service-extra", "Le déploiement vérifie aussi les index Vectorize et les passerelles déclarés par le service."));
    }
    const actions = el("div", "server-service-actions");
    const button = el("button", "button secondary", "Mettre à jour");
    button.type = "button";
    button.dataset.serverService = service.id;
    actions.append(button);
    card.append(actions);
    root.append(card);
  }
}

function workerStatus(report, names) {
  const found = names.map((name) => report.find((worker) => worker.name === name || worker.worker === name));
  if (found.every(Boolean)) {
    const error = found.find((worker) => worker.error);
    if (error) return { state: "warning", label: "À vérifier" };
    const absent = found.filter((worker) => worker.exists !== true).length;
    if (absent) return { state: "warning", label: `${absent} service(s) à déployer` };
    return { state: "ok", label: found.length > 1 ? `${found.length} services déployés` : "Déployé" };
  }
  return { state: "warning", label: "Absent du diagnostic" };
}

function storageIssueCount(storage) {
  if (!storage || typeof storage !== "object") return null;
  return ["missing_databases", "missing_tables", "missing_columns", "extra_columns", "missing_indexes", "mismatched_indexes", "missing_rows", "mismatched_rows", "errors"]
    .reduce((count, key) => count + (Array.isArray(storage[key]) ? storage[key].length : 0), 0);
}

function setCardStatus(id, state, text) {
  const card = document.querySelector(`[data-server-card="${id}"]`);
  if (!card) return;
  card.dataset.state = state;
  const status = card.querySelector(".server-service-state");
  if (status) status.textContent = text;
}

function renderDiagnostics(data) {
  const workers = Array.isArray(data.workers) ? data.workers : [];
  const grid = $("#serverDiagnosticsGrid");
  const resources = data.resources || {};
  const gatewayCount = entries(data.ai_gateways || resources.ai_gateways).length;
  const vectorizeCount = entries(resources.vectorize).length;
  const stores = entries(resources.secrets_store);
  const secrets = stores.reduce((sum, store) => sum + (Array.isArray(store?.secrets) ? store.secrets.length : 0), 0);
  const issues = storageIssueCount(data.storage);
  const manager = data.manager;
  const managerStatus = manager == null
    ? "Non vérifié"
    : !manager.token_configured
      ? "Jeton Cloudflare manquant"
      : !manager.account_configured
        ? "Compte Cloudflare manquant"
        : "Prêt";
  const healthItems = [
    ["Déploiements", `${workers.filter((worker) => worker.exists).length} / ${workers.length || "—"}`],
    ["Bases de données", issues === null ? "Non vérifiées" : issues ? `${issues} point(s) à corriger` : "Schéma conforme"],
    ["Passerelles IA", gatewayCount ? `${gatewayCount} détectée(s)` : "Aucune détectée"],
    ["Index Vectorize", vectorizeCount ? `${vectorizeCount} détecté(s)` : "Aucun détecté"],
    ["Gestionnaire", managerStatus],
  ];
  grid.replaceChildren();
  for (const [label, value] of healthItems) {
    const item = el("div", "server-diagnostic-item");
    item.append(el("span", "server-diagnostic-label", label), el("strong", "server-diagnostic-value", value));
    grid.append(item);
  }

  const mappings = {
    main: ["main-client-worker"],
    account: ["authentication-client-worker"],
    vocal: ["luma-client-worker"],
    ai: ["ai-client-worker"],
    school: ["ed-client-worker", "crons-client-worker"],
    files: ["mega-client-worker"],
    quiz: ["lumaquiz-client-worker"],
  };
  for (const [service, names] of Object.entries(mappings)) {
    const value = workerStatus(workers, names);
    setCardStatus(service, value.state, value.label);
  }
  setCardStatus("database", issues === null ? "unknown" : issues ? "warning" : "ok",
    issues === null ? "Non vérifié" : issues ? `${issues} point(s) à corriger` : "Schéma conforme");

  const secretsSummary = $("#serverSecretSummary");
  if (secretsSummary) {
    secretsSummary.textContent = stores.length
      ? `${stores.length} coffre(s) détecté(s) · ${secrets} nom(s) de secret contrôlé(s) · valeurs masquées`
      : resources?.secrets_store?.error
        ? "Diagnostic des coffres indisponible."
        : "Aucun coffre détecté ou diagnostic indisponible. Les valeurs ne sont jamais affichées.";
  }
  const checkedAt = data.checked_at ? new Date(data.checked_at) : null;
  const when = checkedAt && !Number.isNaN(checkedAt.getTime())
    ? ` · ${checkedAt.toLocaleString("fr-FR")}` : "";
  const missing = workers.filter((worker) => !worker.exists || worker.error).length;
  const managerUnavailable = manager != null && (!manager.token_configured || !manager.account_configured);
  const unavailable = Boolean(data.fleet_error || data.resources?.error || !workers.length || issues === null);
  const state = missing || (issues || 0) || unavailable || managerUnavailable ? "warning" : "success";
  setDiagnosticStatus(
    `${unavailable ? "Diagnostic partiel" : missing || (issues || 0) ? `${missing + (issues || 0)} point(s) à examiner` : "Vérifications terminées"}${when}`,
    state,
  );
}

async function runDiagnostics() {
  updateButtons(true);
  startProgress("Vérification des services du compte…");
  setDiagnosticStatus("Le diagnostic est en cours…");
  try {
    const data = await request("/api/settings/server/diagnostics");
    renderDiagnostics(data);
    finishProgress(true, "Diagnostic terminé");
  } catch (error) {
    setDiagnosticStatus(readable(error, "Diagnostic indisponible. Réessayez dans un instant."), "error");
    finishProgress(false, "Diagnostic interrompu");
  } finally {
    updateButtons(false);
  }
}

async function runUpdate(serviceId) {
  const service = SERVICE_CARDS.find((entry) => entry.id === serviceId);
  const actions = service?.actions || (serviceId === "all" ? ["all"] : []);
  if (!actions.length) return;
  updateButtons(true);
  const title = service?.title || "Lumaris";
  const button = document.querySelector(`[data-server-service="${serviceId}"]`);
  if (button) button.textContent = "Mise à jour…";
  setCardStatus(serviceId, "busy", "Mise à jour en cours…");
  startProgress(`Mise à jour · ${title}`);
  let summary = "Mise à jour terminée";
  try {
    for (let index = 0; index < actions.length; index++) {
      const action = actions[index];
      const label = ACTION_LABELS[action] || "Service Lumaris";
      const isGlobal = action === "all";
      if (isGlobal) startProgress("Mise à jour complète : données, connexions et services…");
      else progressStep(index, actions.length, label);
      setDiagnosticStatus(isGlobal
        ? "L’updateur suit l’ordre des dépendances. Cette opération peut prendre quelques minutes."
        : `Mise à jour en cours · ${label}`);
      const result = await request("/api/settings/server/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const failure = findActionError(result?.result);
      if (failure) throw new Error(failure);
      summary = actionSummary(action, result?.result);
      progressStep(index, actions.length, label, true);
    }
    finishProgress(true, "Mise à jour terminée");
    setCardStatus(serviceId, "ok", summary);
    setDiagnosticStatus(`${title} · ${summary}`, "success");
  } catch (error) {
    const message = readable(error, "La mise à jour n’a pas abouti. Réessayez dans un instant.");
    finishProgress(false, "Mise à jour interrompue");
    setCardStatus(serviceId, "error", `Échec · ${message}`);
    setDiagnosticStatus(`${title} · Mise à jour interrompue · ${message}`, "error");
  } finally {
    if (button) button.textContent = "Mettre à jour";
    updateButtons(false);
  }
}

async function deployWorkerAction(action) {
  const label = ACTION_LABELS[action] || "Service Lumaris";
  const result = await request("/api/settings/server/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  });
  const failure = findActionError(result?.result);
  if (failure) throw new Error(failure);
  return label;
}

async function runUpdateWorkers() {
  updateButtons(true);
  const failures = [];
  let notAttempted = 0;
  try {
    startProgress(`Déploiement des ${ALL_WORKER_ACTIONS.length} workers, un par un…`);
    for (let index = 0; index < ALL_WORKER_ACTIONS.length; index++) {
      const action = ALL_WORKER_ACTIONS[index];
      const label = ACTION_LABELS[action] || action;
      progressStep(index, ALL_WORKER_ACTIONS.length, label);
      setDiagnosticStatus(`Mise à jour en cours · ${label}`);
      try {
        await deployWorkerAction(action);
        progressStep(index, ALL_WORKER_ACTIONS.length, label, true);
      } catch (error) {
        const message = readable(error, "la mise à jour n’a pas abouti");
        failures.push(`${label} — ${message}`);
        progressStep(index, ALL_WORKER_ACTIONS.length, `${label} — échec`, true);
        if (action === "updater" && ["updater_unavailable", "updater_unreachable"].includes(error?.message)) {
          notAttempted = ALL_WORKER_ACTIONS.length - index - 1;
          break;
        }
      }
    }
    finishProgress(
      failures.length === 0,
      notAttempted ? "Déploiement interrompu" : failures.length ? "Déploiement partiel" : "Tous les workers déployés",
    );
  } finally {
    updateButtons(false);
  }
  if (failures.length) {
    const status = notAttempted
      ? `Déploiement interrompu · ${failures.length} échec(s) · ${notAttempted} worker(s) non tenté(s) · ${failures[0]}`
      : `Déploiement partiel · ${failures.length} échec(s) · ${failures[0]}`;
    setDiagnosticStatus(status, "error");
  } else {
    setDiagnosticStatus("Tous les workers déployés", "success");
  }
}

export function initServerSettings() {
  if (!$("#serverServiceGrid")) return;
  renderServiceCards();
  $("#serverDiagnoseButton")?.addEventListener("click", runDiagnostics);
  $("#serverUpdateAllButton")?.addEventListener("click", () => runUpdate("all"));
  $("#serverUpdateWorkersButton")?.addEventListener("click", runUpdateWorkers);
  document.querySelectorAll("[data-server-service]").forEach((button) => {
    button.addEventListener("click", () => runUpdate(button.dataset.serverService));
  });
}
