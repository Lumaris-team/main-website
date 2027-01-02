import { authedFetch } from "/lib/auth.js";

// The updater goes first: the next steps then use its latest version. Each step
// is its own request, which gives every deployment a fresh Cloudflare budget.
// `seconds` is only a first guess, replaced by the durations measured here.
const STEPS = [
  { action: "updater", label: "Préparation", seconds: 20 },
  { action: "database", label: "Organisation des données", seconds: 40 },
  { action: "gateway", label: "Connexions IA", seconds: 8 },
  { action: "school", label: "ÉcoleDirecte", seconds: 20 },
  { action: "files", label: "Fichiers", seconds: 20 },
  { action: "account", label: "Connexion et sessions", seconds: 20 },
  { action: "automation", label: "Automatisations", seconds: 20 },
  { action: "ai", label: "Intelligence artificielle", seconds: 25 },
  { action: "vocal", label: "Luma", seconds: 20 },
  { action: "main", label: "Espace de travail", seconds: 25 },
  { action: "quiz", label: "LumaQuiz", seconds: 20 },
];
const DURATIONS = "lumaris_update_durations";
const UPDATER_MISSING = new Set(["updater_unavailable", "updater_unreachable", "cloudflare_token_missing", "cloudflare_account_missing", "cloudflare_access_denied"]);

const $ = (id) => document.getElementById(id);

function readDurations() {
  try { return JSON.parse(localStorage.getItem(DURATIONS) || "{}") || {}; } catch { return {}; }
}

/** First error found in the answer of the updater, or "". */
function failureIn(value, depth = 0) {
  if (depth > 5 || !value || typeof value !== "object") return "";
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = failureIn(item, depth + 1);
      if (found) return found;
    }
    return "";
  }
  if (typeof value.error === "string" && value.error) return value.error;
  if (value.status === "error" || value.completed === false || value.errors?.length) return "step_failed";
  return ["result", "workers", "storage", "ai_gateways"].map((key) => failureIn(value[key], depth + 1)).find(Boolean) || "";
}

async function run(action) {
  const response = await authedFetch("/api/settings/server/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  });
  const json = await response.json().catch(() => ({}));
  const data = json?.resp ?? json;
  const failure = data?.error || failureIn(data?.result) || (response.ok ? "" : "step_failed");
  if (failure) throw new Error(failure);
}

function show(percent) {
  const value = Math.floor(percent);
  $("serverUpdatePercent").textContent = `${value} %`;
  $("serverUpdateTrack").setAttribute("aria-valuenow", String(value));
  $("serverUpdateTrack").firstElementChild.style.transform = `scaleX(${percent / 100})`;
}

// Between two finished steps, the bar moves with the usual duration of the
// current one and slows down near its end: it never goes ahead of the facts.
function advance(from, to, seconds) {
  const start = Date.now();
  let frame = 0;
  const draw = () => {
    const elapsed = (Date.now() - start) / 1000;
    show(from + (to - from) * 0.95 * (1 - Math.exp(-1.6 * elapsed / seconds)));
    frame = requestAnimationFrame(draw);
  };
  draw();
  return () => cancelAnimationFrame(frame);
}

async function update() {
  const panel = $("serverUpdate"), button = $("serverUpdateButton");
  const durations = readDurations();
  const secondsOf = (step) => Number(durations[step.action]) || step.seconds;
  const total = STEPS.reduce((sum, step) => sum + secondsOf(step), 0);
  const failed = [];
  let done = 0;
  let stopped = false;
  const leaving = (event) => event.preventDefault();

  panel.dataset.state = "running";
  button.hidden = true;
  $("serverUpdateTrack").hidden = false;
  $("serverUpdateDetail").textContent = "Vous pouvez continuer à utiliser Lumaris dans un autre onglet.";
  window.addEventListener("beforeunload", leaving);
  for (const step of STEPS) {
    $("serverUpdateTitle").textContent = step.label;
    const seconds = secondsOf(step);
    const from = done / total * 100;
    done += seconds;
    const stop = advance(from, done / total * 100, seconds);
    const start = Date.now();
    try {
      await run(step.action);
      durations[step.action] = Math.max(1, Math.round((Date.now() - start) / 1000));
    } catch (error) {
      failed.push(step.label);
      stopped = UPDATER_MISSING.has(error?.message);
    } finally {
      stop();
    }
    if (stopped) break;
    show(done / total * 100);
  }
  window.removeEventListener("beforeunload", leaving);
  try { localStorage.setItem(DURATIONS, JSON.stringify(durations)); } catch { /* private browsing */ }

  button.hidden = false;
  button.textContent = failed.length ? "Réessayer" : "Mettre à jour Lumaris";
  panel.dataset.state = failed.length ? "error" : "done";
  $("serverUpdateTitle").textContent = stopped ? "Mise à jour impossible" : failed.length ? "Mise à jour incomplète" : "Lumaris est à jour";
  $("serverUpdateDetail").textContent = stopped
    ? "Le service de mise à jour de ce compte ne répond pas. Écrivez à l’équipe depuis la page Aide."
    : failed.length ? `À refaire : ${failed.join(", ")}. Le reste est à jour et votre espace fonctionne.`
      : "Rechargez les pages déjà ouvertes pour profiter de la nouvelle version.";
}

export function initServerSettings() {
  $("serverUpdateButton")?.addEventListener("click", update);
}
