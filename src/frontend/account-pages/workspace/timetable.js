import { authedFetch } from "/lib/auth.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

// ================= Emploi du temps (ÉcoleDirecte) =================
// The worker owns the whole ED session (login, cookies, and the 2FA QCM —
// answered automatically server-side from the worker's secrets). This
// module only asks for the timetable and renders the week grids.

const DAY_ORDER = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const DAY_LABELS = {
  lundi: "Lundi", mardi: "Mardi", mercredi: "Mercredi",
  jeudi: "Jeudi", vendredi: "Vendredi", samedi: "Samedi", dimanche: "Dimanche",
};

let lastData = null; // { semaineA, semaineB }
let lastDataAt = 0;
const DATA_TTL = 5 * 60_000; // reuse a fresh timetable instead of refetching ED
let loading = false;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function todayDayKey() {
  const names = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
  return names[new Date().getDay()];
}

// ---------- API ----------
// When the ED session is cold (GTK blocked from Worker IPs), apiEd intercepts
// the response, opens the GTK-paste modal, and retries once after a
// successful reconnect — callers never see the cold state.
async function apiEdOnce(subpath, opts) {
  const res = await authedFetch(`/api/ed/${subpath}`, {
    method: opts?.method || "GET",
    headers: { ...(opts?.body ? { "Content-Type": "application/json" } : {}), ...(opts?.headers || {}) },
    ...(opts?.body ? { body: JSON.stringify(opts.body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data?.resp ?? data;
}

export async function apiEd(subpath, opts = {}) {
  const data = await apiEdOnce(subpath, opts);
  // Cold session: never block the caller — the response carries `cached`
  // (last-known D1 snapshot). The reconnect modal is NOT opened here: each
  // view offers its own « Reconnecter » button so the window never pops up
  // (and closes) on its own.
  return data;
}

// Rebuilds the {semaineA, semaineB} week grids from the raw
// emploidutemps.awp payload captured in the last browser-driven ED import
// (school_data.ed_imports). Returns null when no usable snapshot exists.
function cachedTimetableWeeks(cached) {
  const at = cached?.timetable_at || cached?.snapshot_at || null;
  // 1) Last processed grids persisted by the worker (ed_timetable).
  const direct = cached?.timetable;
  if (direct?.semaineA && direct?.semaineB) {
    return { semaineA: direct.semaineA, semaineB: direct.semaineB, _cached_at: at };
  }
  // 2) Raw course list — from ed_timetable ({raw:[…]}) or the last browser
  //    import payload (school_data.ed_imports → payloads.timetable).
  const payload = direct?.raw ? { data: direct.raw }
    : Array.isArray(direct) ? { data: direct }
    : direct?.data ? direct
    : cached?.payloads?.timetable;
  const raw = payload?.data ?? payload?.json?.data;
  const courses = Array.isArray(raw) ? raw : (Array.isArray(raw?.cours) ? raw.cours : null);
  if (!courses?.length) return null;

  const DAY_INDEX = { 0: "dimanche", 1: "lundi", 2: "mardi", 3: "mercredi", 4: "jeudi", 5: "vendredi", 6: "samedi" };
  const out = { semaineA: {}, semaineB: {}, _cached_at: at };
  for (const w of ["semaineA", "semaineB"]) for (const d of DAY_ORDER) out[w][d] = [];

  const now = new Date();
  const dow = now.getDay() === 0 ? 7 : now.getDay(); // lundi=1 … dimanche=7
  const monday = new Date(now);
  monday.setDate(now.getDate() - dow + 1);
  monday.setHours(0, 0, 0, 0);
  const weekStart = [monday, new Date(monday.getTime() + 7 * 86400000)];

  for (const c of courses) {
    const start = c?.horaireDebut ?? c?.start;
    if (!start) continue;
    const d = new Date(start);
    if (Number.isNaN(d.getTime())) continue;
    const dayName = DAY_INDEX[d.getDay()];
    if (!dayName) continue;
    const weekIdx = d >= weekStart[1] ? 1 : d >= weekStart[0] ? 0 : -1;
    if (weekIdx === -1) continue;
    out[weekIdx === 0 ? "semaineA" : "semaineB"][dayName].push(c);
  }
  return out;
}

async function fetchTimetable() {
  const resp = await apiEd("timetable", { headers: { filter: "true" } });
  if (resp?.qcm_required) {
    // Should not happen: the worker auto-answers the QCM from its secrets.
    // Reaching this means the question wasn't recognized — surface it.
    throw new Error(`Vérification ÉcoleDirecte requise : « ${resp.question || "question inconnue"} »`);
  }
  if (resp?.ed_session_cold) {
    const cached = cachedTimetableWeeks(resp.cached);
    if (cached) return cached;
    const reason = resp?.error ? ` (${resp.error})` : "";
    throw new Error(`ÉcoleDirecte hors ligne${reason} — reconnecte-toi pour voir l'emploi du temps.`);
  }
  if (resp?.timetable?.json || resp?.ok === false) {
    throw new Error(resp?.error || "Réponse ÉcoleDirecte invalide");
  }
  return resp;
}

// ---------- Rendering ----------
function courseCard(c) {
  const start = c.horaireDebut ?? c.start ?? "";
  const end = c.horaireFin ?? c.end ?? "";
  const subject = c.matiereEnseignee || c.libelle || c.matiere || "Cours";
  const teacher = c.enseignant || c.professeur || "";
  const room = c.salle || "";
  const cancelled = c.isAnnule === true || c.isAnnule === 1 || c.isAnnule === "true";
  const sub = c.isSousMatter === true || c.isSousMatter === 1;
  return `
    <div class="ws-tt-course ${cancelled ? "is-cancelled" : ""} ${sub ? "is-sub" : ""}">
      <div class="ws-tt-time">${esc(start)}${end ? `–${esc(end)}` : ""}</div>
      <div class="ws-tt-subject">${esc(subject)}${cancelled ? " <span class=\"ws-tt-cancel\">(annulé)</span>" : ""}</div>
      ${teacher ? `<div class="ws-tt-meta">${esc(teacher)}</div>` : ""}
      ${room ? `<div class="ws-tt-meta">${esc(room)}</div>` : ""}
    </div>`;
}

function weekGrid(week, isCurrent) {
  const today = isCurrent ? todayDayKey() : null;
  const cols = DAY_ORDER.map((day) => {
    const courses = Array.isArray(week?.[day]) ? week[day] : [];
    const sorted = [...courses].sort((a, b) => String(a.horaireDebut ?? "").localeCompare(String(b.horaireDebut ?? "")));
    return `
      <div class="ws-tt-day ${day === today ? "is-today" : ""}">
        <div class="ws-tt-day-name">${DAY_LABELS[day]}${day === today ? ' <span class="ws-tt-today-tag">Aujourd’hui</span>' : ""}</div>
        <div class="ws-tt-day-list">
          ${sorted.length ? sorted.map(courseCard).join("") : `<div class="ws-tt-empty-day">—</div>`}
        </div>
      </div>`;
  }).join("");
  return `<div class="ws-tt-grid">${cols}</div>`;
}

export function edtStats() {
  if (!lastData) return null;
  let slots = 0;
  const subjects = new Set();
  for (const week of [lastData.semaineA, lastData.semaineB]) {
    for (const day of DAY_ORDER) {
      for (const c of week?.[day] || []) {
        if (c.isAnnule) continue;
        slots++;
        const s = c.matiereEnseignee || c.libelle || c.matiere;
        if (s) subjects.add(s);
      }
    }
  }
  return [[slots, "créneaux"], [subjects.size, "matières"]];
}

// Warm the timetable cache at workspace boot — the Planning view then
// renders instantly. Best-effort: failures are swallowed (the view retries).
export async function prefetchTimetable() {
  if (lastData && Date.now() - lastDataAt < DATA_TTL) return;
  try {
    lastData = await fetchTimetable();
    lastDataAt = Date.now();
  } catch { /* ED may be down or asking the QCM — the view will retry */ }
}

export async function renderTimetable() {
  const view = document.getElementById("timetableView");
  if (!view) return;
  view.hidden = false;
  if (loading) return;
  loading = true;
  try {
    if (!lastData) {
      view.innerHTML = `<div class="ws-tt-loading">Connexion à ÉcoleDirecte…</div>`;
    }
    const data = lastData && Date.now() - lastDataAt < DATA_TTL ? lastData : await fetchTimetable();
    if (!data) return;
    lastData = data;
    lastDataAt = Date.now();
    const hasA = DAY_ORDER.some((d) => (data.semaineA?.[d] || []).length);
    const hasB = DAY_ORDER.some((d) => (data.semaineB?.[d] || []).length);
    if (!hasA && !hasB) {
      view.innerHTML = `<div class="ws-empty"><div class="ws-empty-icon">${uiIcon("sparkles", 30)}</div><p class="ws-empty-title">Aucun cours</p><p class="ws-empty-sub">ÉcoleDirecte n'a renvoyé aucun créneau pour les deux prochaines semaines.</p></div>`;
      return;
    }
    const staleNote = data._cached_at
      ? `<p class="ws-tt-stale">Données ÉcoleDirecte du ${esc(new Date(data._cached_at).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }))} — session expirée. <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ed-reconnect>Reconnecter ÉcoleDirecte</button> <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ed-refresh>Actualiser</button></p>`
      : "";
    view.innerHTML = `
      <div class="ws-tt">
        <div class="ws-tt-toolbar"><button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ed-refresh>⟳ Actualiser</button></div>
        ${staleNote}
        <section class="ws-tt-week">
          <h3 class="ws-tt-week-title">Cette semaine</h3>
          ${weekGrid(data.semaineA, true)}
        </section>
        <section class="ws-tt-week">
          <h3 class="ws-tt-week-title">Semaine suivante</h3>
          ${weekGrid(data.semaineB, false)}
        </section>
      </div>`;
    view.querySelectorAll("[data-ed-reconnect]").forEach((b) => b.addEventListener("click", () => openEdReconnect()));
    view.querySelectorAll("[data-ed-refresh]").forEach((b) => b.addEventListener("click", () => openEdRefresh()));
  } catch (err) {
    view.innerHTML = `<div class="ws-empty"><div class="ws-empty-icon">${uiIcon("sparkles", 30)}</div><p class="ws-empty-title">ÉcoleDirecte indisponible</p><p class="ws-empty-sub">${esc(err.message || "Erreur de synchronisation")}</p><button class="ws-btn ws-btn-ghost" type="button" id="ttRetry">Réessayer</button> <button class="ws-btn ws-btn-primary" type="button" data-ed-reconnect>Reconnecter ÉcoleDirecte</button> <button class="ws-btn ws-btn-ghost" type="button" data-ed-refresh>Actualiser</button></div>`;
    view.querySelector("#ttRetry")?.addEventListener("click", () => { lastData = null; renderTimetable(); });
    view.querySelectorAll("[data-ed-reconnect]").forEach((b) => b.addEventListener("click", () => openEdReconnect()));
    view.querySelectorAll("[data-ed-refresh]").forEach((b) => b.addEventListener("click", () => openEdRefresh()));
  } finally {
    loading = false;
  }
}

// Ouvre la fenêtre de reconnexion ED à la demande — jamais automatiquement.
async function openEdReconnect() {
  const { openEdConnectModal } = await import("./ed-connect.js");
  openEdConnectModal({
    onDone: () => { lastData = null; renderTimetable().catch(() => {}); },
  });
}

// « Actualiser » — login manuel par identifiants côté worker, puis reload.
async function openEdRefresh() {
  const { openEdRefreshModal } = await import("./ed-connect.js");
  openEdRefreshModal({
    onDone: () => { lastData = null; renderTimetable().catch(() => {}); },
  });
}
