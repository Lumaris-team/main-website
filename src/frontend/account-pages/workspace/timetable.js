import { taskDay, taskDate, taskDone } from "/lib/task-dates.mjs";
import { authedFetch } from "/lib/auth.js";
import { icon as uiIcon } from "/lib/ui-icons.js";
import { lumarisAlert } from "/lib/dialog.js";
import { classDaysFor } from "./ed-blocks.js";

// ================= Emploi du temps (ÉcoleDirecte) =================
// ÉcoleDirecte is contacted on the device; the worker serves its sanitized
// timetable mirror.

const DAY_ORDER = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const DAY_LABELS = {
  lundi: "Lundi", mardi: "Mardi", mercredi: "Mercredi",
  jeudi: "Jeudi", vendredi: "Vendredi", samedi: "Samedi", dimanche: "Dimanche",
};

let lastData = null; // { semaineA, semaineB }
let lastDataAt = 0;
const DATA_TTL = 5 * 60_000; // reuse a fresh timetable instead of refetching ED
let loading = false;
const VIEW_MODES = ["two-weeks", "week", "day"];
let viewMode = (() => {
  try { const saved = localStorage.getItem("lumaris.timetable.viewMode"); return VIEW_MODES.includes(saved) ? saved : "two-weeks"; }
  catch { return "two-weeks"; }
})();
let viewDate = (() => {
  try { return parseDateKey(localStorage.getItem("lumaris.timetable.viewDate")) || startOfToday(); }
  catch { return startOfToday(); }
})();

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function startOfToday() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}
function parseDateKey(value) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(value || ""))) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) || dateKeyOf(date) !== value ? null : date;
}
function dateKeyOf(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function addDays(date, amount) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  result.setDate(result.getDate() + amount);
  return result;
}
function mondayOf(date) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  result.setDate(result.getDate() - ((result.getDay() + 6) % 7));
  return result;
}
function viewLength() { return viewMode === "two-weeks" ? 14 : viewMode === "week" ? 7 : 1; }
function horizonEnd() {
  const today = startOfToday();
  return new Date(today.getFullYear(), today.getMonth() + 3, today.getDate());
}
function viewBounds() {
  const today = startOfToday();
  const min = viewMode === "day" ? today : mondayOf(today);
  const end = horizonEnd();
  const max = viewMode === "day" ? end : mondayOf(addDays(end, -(viewLength() - 1)));
  return { min, max: max < min ? min : max };
}
function normalizeViewDate(date) {
  const candidate = viewMode === "day" ? new Date(date.getFullYear(), date.getMonth(), date.getDate()) : mondayOf(date);
  const { min, max } = viewBounds();
  return candidate < min ? min : candidate > max ? max : candidate;
}
function periodLabel(start, count) {
  const end = addDays(start, count - 1);
  const fmt = (date, options) => new Intl.DateTimeFormat("fr-FR", options).format(date);
  if (count === 1) return fmt(start, { weekday: "long", day: "numeric", month: "long" });
  return `${fmt(start, { day: "numeric", month: "short" })} – ${fmt(end, { day: "numeric", month: "short", year: "numeric" })}`;
}
function saveViewState() {
  try {
    localStorage.setItem("lumaris.timetable.viewMode", viewMode);
    localStorage.setItem("lumaris.timetable.viewDate", dateKeyOf(viewDate));
  } catch { /* the view still works when storage is disabled */ }
}

// ---------- API ----------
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

async function fetchTimetable() {
  const resp = await apiEd("timetable", { headers: { filter: "true" } });
  if (resp?.error || resp?.timetable?.json || resp?.ok === false) {
    throw new Error(resp?.error || "Réponse ÉcoleDirecte invalide");
  }
  if (!resp?.semaineA || !resp?.semaineB) throw new Error("Emploi du temps indisponible.");
  return resp._mirror ? {...resp,_cached_at:resp.timetable_at} : resp;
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

function cancellationDateLabel(value) {
  if (!/^\d{4}-\d\d-\d\d$/.test(String(value || ""))) return "Date à confirmer";
  const date = new Date(`${value}T12:00:00`);
  return new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(date);
}

function cancelledCoursesSection(data) {
  if (!Array.isArray(data?.cancelledNext3Months)) return "";
  const courses = data.cancelledNext3Months;
  const content = courses.length
    ? `<ul class="ws-tt-cancellations-list">${courses.map((course) => {
        const time = [course.horaireDebut, course.horaireFin].filter(Boolean).map(esc).join("–");
        return `<li class="ws-tt-cancellation">
          <div class="ws-tt-cancellation-date"><span>${esc(cancellationDateLabel(course.date))}</span>${time ? `<time>${time}</time>` : ""}</div>
          <div class="ws-tt-cancellation-info"><strong>${esc(course.subject || "Cours")}</strong>${course.salle ? `<span>${esc(course.salle)}</span>` : ""}</div>
          <span class="ws-tt-cancellation-badge">Annulé</span>
        </li>`;
      }).join("")}</ul>`
    : `<p class="ws-tt-cancellations-empty">Aucun cours annulé sur les trois prochains mois.</p>`;
  return `<section class="ws-tt-cancellations" aria-labelledby="ttCancellationsTitle">
    <div class="ws-tt-cancellations-heading"><div><p class="ws-tt-cancellations-kicker">ÉcoleDirecte · 3 prochains mois</p><h3 id="ttCancellationsTitle">Cours annulés</h3></div><span class="ws-tt-cancellations-count">${courses.length}</span></div>
    ${content}
  </section>`;
}

function courseDateTime(course) {
  if (!course) return "Date à confirmer";
  const date = cancellationDateLabel(course.date);
  const time = [course.horaireDebut, course.horaireFin].filter(Boolean).map(esc).join("–");
  return `${esc(date)}${time ? ` · ${time}` : ""}`;
}

function courseChangeSummary(change) {
  const before = change?.before;
  const after = change?.after || change;
  const fields = new Set(Array.isArray(change?.changedFields) ? change.changedFields : []);
  const lines = [];
  if (fields.has("date") || fields.has("horaireDebut") || fields.has("horaireFin")) {
    lines.push(`<span><b>Horaire</b> ${courseDateTime(before)} <span aria-hidden="true">→</span> ${courseDateTime(after)}</span>`);
  }
  if (fields.has("subject")) lines.push(`<span><b>Matière</b> ${esc(before?.subject || "Cours")} <span aria-hidden="true">→</span> ${esc(after?.subject || "Cours")}</span>`);
  if (fields.has("salle")) lines.push(`<span><b>Salle</b> ${esc(before?.salle || "Non précisée")} <span aria-hidden="true">→</span> ${esc(after?.salle || "Non précisée")}</span>`);
  if (fields.has("isAnnule")) lines.push(`<span>Le statut du cours a changé.</span>`);
  if (!lines.length) lines.push(`<span>Modification signalée par ÉcoleDirecte · ${courseDateTime(after)}</span>`);
  return lines.join("");
}

function modifiedCoursesSection(data) {
  if (!Array.isArray(data?.modifiedNext3Months)) return "";
  const courses = data.modifiedNext3Months;
  const content = courses.length
    ? `<ul class="ws-tt-cancellations-list">${courses.map((course) => `<li class="ws-tt-cancellation ws-tt-modification">
        <div class="ws-tt-cancellation-info"><strong>${esc(course.subject || course.after?.subject || "Cours")}</strong><div class="ws-tt-modification-changes">${courseChangeSummary(course)}</div></div>
        <span class="ws-tt-modified-badge">Modifié</span>
      </li>`).join("")}</ul>`
    : `<p class="ws-tt-cancellations-empty">Aucun cours modifié sur les trois prochains mois.</p>`;
  return `<section class="ws-tt-cancellations ws-tt-modifications" aria-labelledby="ttModificationsTitle">
    <div class="ws-tt-cancellations-heading"><div><p class="ws-tt-cancellations-kicker">ÉcoleDirecte · 3 prochains mois</p><h3 id="ttModificationsTitle">Cours modifiés</h3></div><span class="ws-tt-cancellations-count">${courses.length}</span></div>
    ${content}
  </section>`;
}

// ================= Tâches & événements posés sur la grille =================
// Les lignes tasks/events/repeat_* portent une colonne `slot` :
//   "HH:MM-HH:MM" créneau précis · "HH:MM" début seul · "morning" |
//   "afternoon" | "evening" | "allday" période · NULL = non planifié.
// Sur les tables repeat_* le slot s'applique à chaque occurrence.

const ITEM_TABLES = ["tasks", "events", "repeat_tasks", "repeat_events"];
const SLOT_LABELS = { morning: "Matin", afternoon: "Après-midi", evening: "Soir", allday: "Journée" };
// Heures conventionnelles des périodes floues — placent l'item dans la
// journée et servent de remind_date par défaut à la création.
const SLOT_DAYPART_START = { morning: "09:00", afternoon: "14:00", evening: "20:00", allday: "12:00" };
const DAY_WINDOW = [8 * 60, 19 * 60]; // bornes des « créneaux libres » affichés
const MIN_FREE_GAP = 45;

let userItems = null; // { table: [row…] }
let userItemsAt = 0;
const ITEMS_TTL = 60_000;

// Injecté par script.js : ouvre le panneau détail d'une tâche et recharge
// le cache tâches principal après une mutation faite depuis cet onglet.
let ttHooks = { onOpenTask: null, onChanged: null, onToggleTask: null };
export function initTimetable(hooks = {}) {
  ttHooks = { ...ttHooks, ...hooks };
}

async function apiTaskAction(action, payload = {}) {
  const res = await authedFetch(`/api/tasks/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  const resp = data?.resp ?? data;
  if (resp?.error) throw new Error(resp.error);
  return resp;
}

async function loadUserItems(force = false) {
  if (!force && userItems && Date.now() - userItemsAt < ITEMS_TTL) return userItems;
  const resp = await apiTaskAction("list", { tables: ITEM_TABLES });
  userItems = resp?.tables || {};
  userItemsAt = Date.now();
  return userItems;
}

// ---------- occurrence expansion (miroir de script.js) ----------
function parseMaybeJSON(v) {
  if (typeof v !== "string") return v;
  try { return JSON.parse(v); } catch { return v; }
}
function dayKeyOf(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function recurrenceParts(row) {
  const ad = parseMaybeJSON(row?.additional_data);
  const rec = ad?.recurrence && typeof ad.recurrence === "object" && !Array.isArray(ad.recurrence) ? ad.recurrence : null;
  const freq = rec?.freq || row?.frequency || "custom";
  const anchor = row?.remind_date ? taskDate(row.remind_date) : null;
  return { rec, freq, anchor: anchor && !isNaN(anchor) ? anchor : null };
}
// ---------- Jours fériés français + exclusions (miroir script.js) ----------
function easterSunday(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}
const FR_HOLIDAY_FIXED = new Set(["1-1", "5-1", "5-8", "7-14", "8-15", "11-1", "11-11", "12-25"]);
function isFrenchHoliday(y, m, d) {
  if (FR_HOLIDAY_FIXED.has(`${m}-${d}`)) return true;
  const e = easterSunday(y);
  const easter = new Date(Date.UTC(y, e.month - 1, e.day));
  for (const off of [0, 1, 39, 50]) {
    const t = new Date(easter.getTime() + off * 86400000);
    if (t.getUTCMonth() + 1 === m && t.getUTCDate() === d) return true;
  }
  return false;
}
function recurrenceExcluded(rec, d) {
  const skip = rec?.skip;
  if (!skip || typeof skip !== "object") return false;
  if (Array.isArray(skip.ed_break_dates) && skip.ed_break_dates.map(String).includes(dayKeyOf(d))) return true;
  const wd = d.getDay();
  if (skip.weekend && (wd === 0 || wd === 6)) return true;
  if (skip.holidays && isFrenchHoliday(d.getFullYear(), d.getMonth() + 1, d.getDate())) return true;
  const cd = Array.isArray(skip.course_days) ? skip.course_days.map(Number) : [];
  return cd.length > 0 && cd.includes(wd);
}

function occursOnDate(rec, freq, anchor, d) {
  if (dayKeyOf(d) < dayKeyOf(anchor)) return false;
  let match;
  if (freq === "daily") {
    match = true;
  } else if (freq === "weekly") {
    const days = Array.isArray(rec?.days) && rec.days.length ? rec.days.map(Number) : [anchor.getDay()];
    match = days.includes(d.getDay());
  } else if (freq === "monthly") {
    const doms = Array.isArray(rec?.doms) && rec.doms.length ? rec.doms.map(Number) : [rec?.dom || anchor.getDate()];
    const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    match = doms.some((dom) => d.getDate() === Math.min(dom, dim));
  } else if (freq === "yearly") {
    const mo = rec?.month || anchor.getMonth() + 1;
    const dy = rec?.day || anchor.getDate();
    const dim = new Date(d.getFullYear(), mo, 0).getDate();
    match = d.getMonth() + 1 === mo && d.getDate() === Math.min(dy, dim);
  } else {
    match = dayKeyOf(anchor) === dayKeyOf(d);
  }
  return match && !recurrenceExcluded(rec, d);
}
function parseDoneSet(v) {
  try {
    const arr = JSON.parse(v || "[]");
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch { return new Set(); }
}

// Map "YYYY-MM-DD" → [{table,row,dayKey,done}] pour toute la fenêtre
// [winStart, winEnd] (Dates locales, borne fin exclue).
function collectDayItems(winStart, winEnd) {
  const map = new Map();
  const push = (dayKey, entry) => {
    if (!map.has(dayKey)) map.set(dayKey, []);
    map.get(dayKey).push(entry);
  };
  for (const table of ITEM_TABLES) {
    for (const row of userItems?.[table] || []) {
      if (table.includes("repeat")) {
        const { rec, freq, anchor } = recurrenceParts(row);
        if (!anchor) continue;
        const doneSet = parseDoneSet(row.done_dates);
        for (let d = new Date(winStart); d < winEnd; d.setDate(d.getDate() + 1)) {
          if (!occursOnDate(rec, freq, anchor, d)) continue;
          const key = dayKeyOf(d);
          push(key, { table, row, dayKey: key, done: doneSet.has(key) });
        }
      } else {
        const key = taskDay(row.remind_date);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
        const d = new Date(`${key}T12:00:00`);
        if (d < winStart || d >= winEnd) continue;
        push(key, { table, row, dayKey: key, done: taskDone(row.is_done) });
      }
    }
  }
  return map;
}

// ---------- slot parsing ----------
function slotParts(slot) {
  const s = String(slot || "").trim();
  if (!s) return { kind: "none", label: "" };
  if (SLOT_LABELS[s]) return { kind: "daypart", key: s, label: SLOT_LABELS[s] };
  const m = s.match(/^(\d{1,2}):(\d{2})(?:\s*[-–]\s*(\d{1,2}):(\d{2}))?$/);
  if (m) {
    const p2 = (n) => String(n).padStart(2, "0");
    const start = `${p2(m[1])}:${m[2]}`;
    const end = m[3] !== undefined ? `${p2(m[3])}:${m[4]}` : "";
    return { kind: "time", start, end, label: end ? `${start}–${end}` : start, startMin: Number(m[1]) * 60 + Number(m[2]) };
  }
  return { kind: "none", label: "" };
}
const hmToMin = (s) => { const m = String(s || "").match(/^(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const minToHM = (n) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;

function itemCard(it) {
  const isEvent = it.table.includes("event");
  const rep = it.table.includes("repeat");
  const sp = slotParts(it.row.slot);
  const kindLabel = rep ? (isEvent ? "Événement récurrent" : "Tâche récurrente") : (isEvent ? "Événement" : "Tâche");
  return `
    <div class="ws-tt-item ${isEvent ? "is-event" : "is-task"} ${it.done ? "is-done" : ""}" data-tt-open data-table="${it.table}" data-id="${it.row.task_id}" data-occ="${it.dayKey}">
      <div class="ws-tt-item-top">
        <button type="button" class="ws-tt-item-check ${it.done ? "is-done" : ""}" data-tt-toggle title="${it.done ? "Marquer à faire" : "Marquer fait"}">✓</button>
        ${sp.label ? `<span class="ws-tt-item-time">${esc(sp.label)}</span>` : ""}
      </div>
      <div class="ws-tt-item-title">${esc(it.row.title || "Sans titre")}</div>
      <div class="ws-tt-item-kind">${kindLabel}${it.done ? " · fait" : ""}</div>
    </div>`;
}

function freeRowHTML(startMin, endMin, date) {
  return `<button type="button" class="ws-tt-free" data-tt-free data-date="${dateKeyOf(date)}" data-start="${minToHM(startMin)}" data-end="${minToHM(endMin)}">
    <span>＋</span><b>${minToHM(startMin)}–${minToHM(endMin)}</b><span>créneau libre</span>
  </button>`;
}

// Une colonne de jour : cours ED + items utilisateur triés par heure,
// « créneaux libres » calculés sur les intervalles occupés, puis les
// items non horodatés (périodes floues / sans créneau) en bas.
function dayColumn({ date, courses, items, dayView = false }) {
  const dayName = DAY_ORDER[(date.getDay() + 6) % 7];
  const isToday = dateKeyOf(date) === dateKeyOf(startOfToday());
  const sortedCourses = [...(Array.isArray(courses) ? courses : [])]
    .sort((a, b) => String(a.horaireDebut ?? "").localeCompare(String(b.horaireDebut ?? "")));

  // Items horodatés (créneau précis) entrelacés avec les cours.
  const timed = [];
  const untimed = [];
  for (const it of items || []) {
    const sp = slotParts(it.row.slot);
    if (sp.kind === "time") timed.push({ it, min: sp.startMin ?? 0 });
    else untimed.push(it);
  }

  // Intervalles occupés = cours non annulés + items au créneau précis.
  const busy = [];
  for (const c of sortedCourses) {
    if (c.isAnnule === true || c.isAnnule === 1 || c.isAnnule === "true") continue;
    const s = hmToMin(c.horaireDebut ?? c.start);
    const e = hmToMin(c.horaireFin ?? c.end) ?? (s != null ? s + 55 : null);
    if (s != null && e != null) busy.push([s, e]);
  }
  for (const t of timed) {
    const sp = slotParts(t.it.row.slot);
    const s = sp.startMin;
    const e = sp.end ? hmToMin(sp.end) : null;
    if (s != null) busy.push([s, e ?? s + 60]);
  }
  busy.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [s, e] of busy) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  // Créneaux libres dans la journée (08:00–19:00), >= 45 min.
  const free = [];
  let cursor = DAY_WINDOW[0];
  for (const [s, e] of merged) {
    const gs = Math.max(cursor, DAY_WINDOW[0]);
    const ge = Math.min(s, DAY_WINDOW[1]);
    if (ge - gs >= MIN_FREE_GAP) free.push([gs, ge]);
    cursor = Math.max(cursor, e);
  }
  const ge = DAY_WINDOW[1];
  if (ge - Math.max(cursor, DAY_WINDOW[0]) >= MIN_FREE_GAP) free.push([Math.max(cursor, DAY_WINDOW[0]), ge]);

  // Timeline : on fusionne cours + items horodatés par heure de début.
  const entries = [];
  sortedCourses.forEach((c, i) => entries.push({ min: hmToMin(c.horaireDebut ?? c.start) ?? 9999, html: courseCard(c) }));
  for (const t of timed) {
    entries.push({ min: t.min, html: itemCard(t.it), freeAfter: null });
  }
  // Les « libre » s'insèrent à leur position horaire.
  const freeEntries = free.map(([s, e]) => ({ min: s, free: [s, e] }));
  const all = [...entries.map((e) => ({ ...e, free: null })), ...freeEntries]
    .sort((a, b) => a.min - b.min);

  const dayItemsHtml = all.map((e) => e.free ? freeRowHTML(e.free[0], e.free[1], date) : e.html).join("");
  const laterHtml = untimed.length
    ? `<div class="ws-tt-later-title">À faire</div>${untimed.map(itemCard).join("")}`
    : "";

  return `
    <div class="ws-tt-day ${isToday ? "is-today" : ""} ${dayView ? "is-day-view" : ""}">
      <div class="ws-tt-day-head">
        <div class="ws-tt-day-name">${DAY_LABELS[dayName]} · ${date.getDate()} ${new Intl.DateTimeFormat("fr-FR", { month: "long" }).format(date)}${isToday ? ' <span class="ws-tt-today-tag">Aujourd’hui</span>' : ""}</div>
        <button type="button" class="ws-tt-day-add" data-tt-add data-date="${dateKeyOf(date)}" title="Ajouter une tâche ou un événement ce jour">＋</button>
      </div>
      <div class="ws-tt-day-list">
        ${dayItemsHtml}${laterHtml}
        ${!dayItemsHtml && !laterHtml ? `<div class="ws-tt-empty-day">—</div>` : ""}
      </div>
    </div>`;
}

function coursesForDay(data, date) {
  const key = dateKeyOf(date);
  const rangeCourses = Array.isArray(data?.coursesNext3Months)
    ? data.coursesNext3Months.filter((course) => String(course?.date || "").slice(0, 10) === key)
    : [];
  if (rangeCourses.length) return rangeCourses.map((course) => ({
    ...course,
    matiereEnseignee: course.matiereEnseignee || course.subject || course.libelle || "Cours",
    horaireDebut: course.horaireDebut || course.start || "",
    horaireFin: course.horaireFin || course.end || "",
  }));

  // Older mirrors expose only this and next week. Keep those course rows for
  // the current two-week window while newer mirrors serve the full 3 months.
  const origin = parseDateKey(data?.weekStart) || mondayOf(startOfToday());
  const index = Math.round((date - origin) / 86400000);
  if (index < 0 || index >= 14) return [];
  const grid = data?.[index < 7 ? "semaineA" : "semaineB"];
  const name = DAY_ORDER[index % 7];
  return Array.isArray(grid?.[name]) ? grid[name] : [];
}

function weekGrid(data, weekStart, dayItems, dayView = false) {
  const count = dayView ? 1 : 7;
  const cols = Array.from({ length: count }, (_, dayIdx) => {
    const date = addDays(weekStart, dayIdx);
    const key = dateKeyOf(date);
    return dayColumn({ date, courses: coursesForDay(data, date), items: dayItems?.get(key) || [], dayView });
  }).join("");
  return `<div class="ws-tt-grid${dayView ? " ws-tt-grid-day" : ""}">${cols}</div>`;
}

function timetableControls(start) {
  const labels = { "two-weeks": "2 semaines", week: "1 semaine", day: "1 jour" };
  const { min, max } = viewBounds();
  return `<div class="ws-tt-controls">
    <div class="ws-tt-mode" role="group" aria-label="Affichage du planning">
      ${VIEW_MODES.map((mode) => `<button type="button" data-tt-mode="${mode}" aria-pressed="${viewMode === mode}">${labels[mode]}</button>`).join("")}
    </div>
    <div class="ws-tt-period">
      <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-tt-shift="-1" aria-label="Période précédente"${start <= min ? " disabled" : ""}>‹</button>
      <label><span>${viewMode === "day" ? "Jour" : "Semaine de départ"}</span><input type="date" data-tt-date-picker value="${dateKeyOf(start)}" min="${dateKeyOf(min)}" max="${dateKeyOf(max)}" aria-label="Choisir ${viewMode === "day" ? "un jour" : "une semaine"}"></label>
      <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-tt-shift="1" aria-label="Période suivante"${start >= max ? " disabled" : ""}>›</button>
      <span class="ws-tt-period-label">${esc(periodLabel(start, viewLength()))}</span>
    </div>
    <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ed-refresh>⟳ Actualiser</button>
  </div>`;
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
    // Items utilisateur (tâches/événements) — best-effort : une panne ici
    // n'empêche pas d'afficher les cours ED.
    try { await loadUserItems(); } catch { userItems = userItems || {}; }
    viewDate = normalizeViewDate(viewDate);
    saveViewState();
    const start = viewMode === "day" ? viewDate : mondayOf(viewDate);
    const count = viewLength();
    const winStart = start;
    const winEnd = addDays(start, count);
    const dayItems = collectDayItems(winStart, winEnd);
    const visibleDates = Array.from({ length: count }, (_, index) => addDays(start, index));
    const hasCourses = visibleDates.some((date) => coursesForDay(data, date).length > 0);
    const hasItems = [...dayItems.values()].some((items) => items.length > 0);
    // La grille reste affichée même vide : les jours sans cours ED sont
    // justement les « créneaux libres » où l'on planifie tâches/événements.
    const emptyNote = !hasCourses && !hasItems
      ? `<p class="ws-tt-stale">Aucun cours ni élément planifié sur cette période. Utilise « ＋ » sur un jour pour y ajouter une tâche ou un événement.</p>`
      : "";
    const staleNote = data._cached_at
      ? `<p class="ws-tt-stale">Données ÉcoleDirecte du ${esc(new Date(data._cached_at).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }))} — session expirée. <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ed-reconnect>Reconnecter ÉcoleDirecte</button> <button class="ws-btn ws-btn-ghost ws-btn-sm" type="button" data-ed-refresh>Actualiser</button></p>`
      : "";
    view.innerHTML = `
      <div class="ws-tt">
        ${timetableControls(start)}
        ${staleNote}
        ${emptyNote}
        ${viewMode === "two-weeks" ? [0, 7].map((offset) => {
          const weekStart = addDays(start, offset);
          return `<section class="ws-tt-week"><h3 class="ws-tt-week-title">Semaine du ${esc(periodLabel(weekStart, 7))}</h3>${weekGrid(data, weekStart, dayItems)}</section>`;
        }).join("") : viewMode === "week"
          ? `<section class="ws-tt-week"><h3 class="ws-tt-week-title">Semaine du ${esc(periodLabel(start, 7))}</h3>${weekGrid(data, start, dayItems)}</section>`
          : `<section class="ws-tt-week"><h3 class="ws-tt-week-title">${esc(periodLabel(start, 1))}</h3>${weekGrid(data, start, dayItems, true)}</section>`}
        ${cancelledCoursesSection(data)}
        ${modifiedCoursesSection(data)}
      </div>`;
    bindDayHandlers(view);
    bindTimetableControls(view);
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

// Reconnection depuis une autre sous-partie (par ex. Notes) : invalider le
// miroir en mémoire pour que le prochain affichage lise immédiatement le
// nouvel emploi du temps importé.
window.addEventListener("lumaris-ed-imported", () => {
  lastData = null;
  lastDataAt = 0;
  const view = document.getElementById("timetableView");
  if (view && !view.hidden) renderTimetable().catch(() => {});
});

function bindTimetableControls(view) {
  view.querySelectorAll("[data-tt-mode]").forEach((button) => button.addEventListener("click", () => {
    const nextMode = button.dataset.ttMode;
    if (!VIEW_MODES.includes(nextMode)) return;
    viewMode = nextMode;
    viewDate = normalizeViewDate(viewDate);
    saveViewState();
    renderTimetable();
  }));
  view.querySelector("[data-tt-date-picker]")?.addEventListener("change", (event) => {
    viewDate = normalizeViewDate(parseDateKey(event.currentTarget.value) || viewDate);
    saveViewState();
    renderTimetable();
  });
  view.querySelectorAll("[data-tt-shift]").forEach((button) => button.addEventListener("click", () => {
    const amount = Number(button.dataset.ttShift) * viewLength();
    viewDate = normalizeViewDate(addDays(viewMode === "day" ? viewDate : mondayOf(viewDate), amount));
    saveViewState();
    renderTimetable();
  }));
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
    onDone: () => { lastData = null; userItemsAt = 0; renderTimetable().catch(() => {}); },
  });
}

// ---------- interactions de la grille ----------
function bindDayHandlers(view) {
  view.querySelectorAll("[data-tt-add]").forEach((b) =>
    b.addEventListener("click", () => openSlotEditor({ date: parseDateKey(b.dataset.date) || startOfToday() })));
  view.querySelectorAll("[data-tt-free]").forEach((b) =>
    b.addEventListener("click", () => openSlotEditor({
      date: parseDateKey(b.dataset.date) || startOfToday(),
      preset: { kind: "range", start: b.dataset.start, end: b.dataset.end },
    })));
  view.querySelectorAll("[data-tt-open]").forEach((el) =>
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-tt-toggle]")) return;
      const table = el.dataset.table;
      const id = Number(el.dataset.id);
      const row = (userItems?.[table] || []).find((r) => Number(r.task_id) === id);
      if (row && ttHooks.onOpenTask) ttHooks.onOpenTask(table, row);
    }));
  view.querySelectorAll("[data-tt-toggle]").forEach((b) =>
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      const card = b.closest("[data-tt-open]");
      if (!card) return;
      const table = card.dataset.table;
      const id = Number(card.dataset.id);
      const dayKey = card.dataset.occ || "";
      try {
        const payload = { table, task_id: id };
        if (table.includes("repeat")) payload.date = dayKey;
        if (typeof ttHooks.onToggleTask === "function") await ttHooks.onToggleTask(payload);
        else await apiTaskAction("toggle", payload);
        await loadUserItems(true);
        ttHooks.onChanged?.();
        renderTimetable();
      } catch (err) {
        lumarisAlert(err.message || "Action impossible");
      }
    }));
}

// ---------- éditeur « ajouter au créneau » ----------
function openSlotEditor({ date, preset = null }) {
  const selected = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dayKey = dayKeyOf(selected);
  const wd = selected.getDay(); // 0 = dimanche … 6 = samedi (format recurrence)
  const dom = selected.getDate();

  const state = {
    kind: "tasks",           // tasks | events
    freq: "none",            // none | daily | weekly | monthly
    slot: preset?.kind === "range" ? "range"
        : preset?.kind === "time" ? "time"
        : preset?.kind === "daypart" ? preset.key
        : "allday",
    rangeStart: preset?.start || "08:00",
    rangeEnd: preset?.end || "10:00",
    timeStart: preset?.start || "08:00",
    days: new Set([wd]),
    dom,
  };

  const SLOT_OPTS = [
    ["allday", "Journée"], ["morning", "Matin"], ["afternoon", "Après-midi"],
    ["evening", "Soir"], ["time", "Heure"], ["range", "Créneau"],
  ];
  const FREQ_OPTS = [["none", "Une fois"], ["daily", "Tous les jours"], ["weekly", "Toutes les semaines"], ["monthly", "Tous les mois"]];
  const WD_ORDER = [["L", 1], ["M", 2], ["M", 3], ["J", 4], ["V", 5], ["S", 6], ["D", 0]];

  const root = document.createElement("div");
  root.className = "ws-modal-root"; // passe devant le menu et sa bulle
  root.innerHTML = `
    <div class="ws-modal-backdrop">
      <div class="ws-modal ws-modal-slot" role="dialog" aria-modal="true">
        <div class="ws-modal-head">
          <h2>Ajouter — ${DAY_LABELS[DAY_ORDER[(selected.getDay() + 6) % 7]]} ${selected.getDate()}/${selected.getMonth() + 1}</h2>
          <button class="ws-icon-btn" type="button" data-close>${uiIcon("x", 13)}</button>
        </div>
        <div class="ws-modal-body ws-tt-slotform">
          <label class="ws-field ws-field-wide"><span class="ws-field-label">Titre</span>
            <input type="text" id="se_title" placeholder="Réviser le chapitre 4, Sport, …"></label>
          <div class="ws-field"><span class="ws-field-label">Type</span>
            <div class="ws-segmented" id="se_kind">
              <button type="button" class="ws-seg" data-kind="tasks" data-active="true">Tâche</button>
              <button type="button" class="ws-seg" data-kind="events" data-active="false">Événement</button>
            </div></div>
          <div class="ws-field"><span class="ws-field-label">Récurrence</span>
            <div class="ws-segmented" id="se_freq">
              ${FREQ_OPTS.map(([v, l]) => `<button type="button" class="ws-seg" data-freq="${v}" data-active="${state.freq === v}">${l}</button>`).join("")}
            </div>
            <div id="se_freqcfg" hidden>
              <div class="ws-tt-slot-days" id="se_days">
                ${WD_ORDER.map(([l, d]) => `<button type="button" class="ws-tt-day-chip${state.days.has(d) ? " is-sel" : ""}" data-wd="${d}">${l}</button>`).join("")}
              </div>
              <div class="ws-field-hint" id="se_freqhint">Coche les jours — plusieurs possibles.</div>
            </div>
            <div id="se_monthcfg" hidden>
              <label class="ws-field"><span class="ws-field-label">Jour du mois</span>
                <input type="number" id="se_dom" min="1" max="31" value="${dom}"></label>
            </div>
            <div id="se_excl" hidden>
              <div class="ws-field-hint">Exclure :</div>
              <div class="ws-tt-excl">
                <label><input type="checkbox" data-excl="weekend"> week-end</label>
                <label><input type="checkbox" data-excl="holidays"> jours fériés</label>
                <label title="Jours où un cours a lieu d'après l'emploi du temps"><input type="checkbox" data-excl="course_days" data-excl-days=""> jours de cours</label>
              </div>
            </div>
          </div>
          <div class="ws-field"><span class="ws-field-label">Créneau</span>
            <div class="ws-segmented" id="se_slot">
              ${SLOT_OPTS.map(([v, l]) => `<button type="button" class="ws-seg" data-slot="${v}" data-active="${state.slot === v}">${l}</button>`).join("")}
            </div>
            <div class="ws-tt-slot-times" id="se_slotcfg_time" hidden>
              <input type="time" id="se_time" value="${state.timeStart}">
            </div>
            <div class="ws-tt-slot-times" id="se_slotcfg_range" hidden>
              <input type="time" id="se_rs" value="${state.rangeStart}">
              <span>→</span>
              <input type="time" id="se_re" value="${state.rangeEnd}">
            </div>
          </div>
        </div>
        <div class="ws-modal-foot">
          <span class="ws-modal-foot-spacer"></span>
          <button class="ws-btn ws-btn-ghost" type="button" data-close>Annuler</button>
          <button class="ws-btn ws-btn-primary" type="button" data-submit>Ajouter</button>
        </div>
      </div>
    </div>`;

  const close = () => { root.remove(); };
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  root.querySelector(".ws-modal-backdrop").addEventListener("click", (e) => { if (e.target.classList.contains("ws-modal-backdrop")) close(); });

  // Segmented helpers
  const seg = (id, attr, cb) => {
    root.querySelectorAll(`#${id} [data-${attr}]`).forEach((b) =>
      b.addEventListener("click", () => {
        root.querySelectorAll(`#${id} [data-${attr}]`).forEach((x) => x.dataset.active = "false");
        b.dataset.active = "true";
        cb(b.dataset[attr]);
      }));
  };
  const syncSlotCfg = () => {
    root.querySelector("#se_slotcfg_time").hidden = state.slot !== "time";
    root.querySelector("#se_slotcfg_range").hidden = state.slot !== "range";
  };
  const syncFreqCfg = () => {
    const weekly = state.freq === "weekly";
    const monthly = state.freq === "monthly";
    root.querySelector("#se_freqcfg").hidden = !weekly;
    root.querySelector("#se_monthcfg").hidden = !monthly;
    root.querySelector("#se_excl").hidden = state.freq === "none";
    root.querySelector("#se_freqhint").textContent = weekly
      ? "Coche les jours — plusieurs possibles."
      : "";
  };
  seg("se_kind", "kind", (v) => { state.kind = v; });
  seg("se_freq", "freq", (v) => { state.freq = v; syncFreqCfg(); });
  seg("se_slot", "slot", (v) => { state.slot = v; syncSlotCfg(); });
  root.querySelectorAll("#se_days [data-wd]").forEach((b) =>
    b.addEventListener("click", () => {
      const d = Number(b.dataset.wd);
      if (state.days.has(d)) { if (state.days.size > 1) state.days.delete(d); }
      else state.days.add(d);
      b.classList.toggle("is-sel", state.days.has(d));
    }));
  // « Jours de cours » → résout les weekdays depuis l'emploi du temps
  // (tous cours) au premier cochage — même mécanisme que l'éditeur de tâches.
  root.querySelectorAll("[data-excl]").forEach((b) => b.addEventListener("change", async () => {
    if (b.dataset.excl !== "course_days" || !b.checked || b.dataset.exclDays) return;
    b.disabled = true;
    try {
      const courseDays = await classDaysFor("");
      if (!courseDays.size) {
        b.checked = false;
        lumarisAlert("Aucun jour de cours trouvé dans l'emploi du temps");
      } else {
        b.dataset.exclDays = [...courseDays].sort((a, c) => a - c).join(",");
      }
    } catch (e) {
      b.checked = false;
      lumarisAlert(e?.message || "Emploi du temps indisponible");
    }
    b.disabled = false;
  }));
  syncSlotCfg();
  syncFreqCfg();

  root.querySelector("[data-submit]").addEventListener("click", async () => {
    const title = root.querySelector("#se_title").value.trim();
    if (!title) { root.querySelector("#se_title").focus(); return; }
    const submit = root.querySelector("[data-submit]");
    submit.disabled = true;
    try {
      const isRep = state.freq !== "none";
      const isEvent = state.kind === "events";
      const table = isRep ? (isEvent ? "repeat_events" : "repeat_tasks") : (isEvent ? "events" : "tasks");

      // Heure de début pour remind_date + slot canonique.
      let slotVal = null;
      let startHM = null;
      if (state.slot === "time") {
        startHM = root.querySelector("#se_time").value || "08:00";
        slotVal = startHM;
      } else if (state.slot === "range") {
        const s = root.querySelector("#se_rs").value || "08:00";
        const e = root.querySelector("#se_re").value || "10:00";
        slotVal = `${s}-${e}`;
        startHM = s;
      } else if (state.slot !== "allday") {
        slotVal = state.slot; // morning | afternoon | evening
      } else {
        slotVal = "allday";
      }
      const effectiveStart = startHM || SLOT_DAYPART_START[state.slot] || "12:00";
      const [hh, mm] = effectiveStart.split(":").map(Number);
      const remindDate = new Date(selected.getFullYear(), selected.getMonth(), selected.getDate(), hh, mm);

      const fields = {
        title,
        remind_date: remindDate.toISOString(),
        slot: slotVal,
      };
      // daypart coherence with the detail editor's chips
      if (state.slot === "morning" || state.slot === "afternoon" || state.slot === "allday") fields.daypart = state.slot;

      if (isRep) {
        fields.frequency = state.freq;
        const rec = { freq: state.freq };
        if (state.freq === "weekly") rec.days = [...state.days].sort((a, b) => a - b);
        if (state.freq === "monthly") rec.dom = Math.min(31, Math.max(1, Number(root.querySelector("#se_dom").value) || dom));
        if (startHM) rec.time = startHM;
        const skip = {};
        root.querySelectorAll("[data-excl]").forEach((b) => {
          if (!b.checked) return;
          if (b.dataset.excl === "course_days") {
            const cds = String(b.dataset.exclDays || "").split(",").map(Number).filter((n) => n >= 0 && n <= 6);
            if (cds.length) skip.course_days = [...new Set(cds)].sort((a, c) => a - c);
          } else if (b.dataset.excl === "weekend" || b.dataset.excl === "holidays") {
            skip[b.dataset.excl] = true;
          }
        });
        if (Object.keys(skip).length) rec.skip = skip;
        fields.additional_data = JSON.stringify({ recurrence: rec });
      }

      await apiTaskAction("create", { table, fields });
      await loadUserItems(true);
      ttHooks.onChanged?.();
      close();
      renderTimetable();
    } catch (err) {
      lumarisAlert(err.message || "Création impossible");
      submit.disabled = false;
    }
  });

  document.body.appendChild(root);
  root.querySelector("#se_title")?.focus();
}
