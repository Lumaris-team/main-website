import { taskDay, taskDone } from "/lib/task-dates.mjs";
import { PERIOD_LABELS } from "/lib/grades.mjs";
import { landscape } from "/pages/landscape.js";
import { authedFetch } from "/lib/auth.js";
import { icon as uiIcon } from "/lib/ui-icons.js";

const syncLabel = document.getElementById("syncLabel");
const clockLabel = document.getElementById("clockLabel");
const userNameEl = document.getElementById("userName");
const dateLabel = document.getElementById("dateLabel");
const smartSub = document.getElementById("smartSub");


/* ================= Helpers ================= */

const DAY = 86400000;
const pad = (n) => String(n).padStart(2, "0");

function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDay(v) {
  if (!v) return null;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); // ISO
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})/); // JJ/MM/AAAA
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  const d = new Date(s);
  return isNaN(d) ? null : dayKey(d);
}

function todayKey() { return dayKey(new Date()); }

function fmtDay(key, withYear = false) {
  const d = new Date(`${key}T12:00:00`);
  if (isNaN(d)) return key;
  return d.toLocaleDateString("fr-FR", withYear
    ? { weekday: "short", day: "numeric", month: "short", year: "numeric" }
    : { weekday: "short", day: "numeric", month: "short" });
}

function relDay(key) {
  const t = todayKey();
  if (key === t) return "Aujourd'hui";
  const diff = Math.round((new Date(`${key}T12:00:00`) - new Date(`${t}T12:00:00`)) / DAY);
  if (diff === 1) return "Demain";
  if (diff === -1) return "Hier";
  return fmtDay(key);
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function api(path, payload = {}) {
  const res = await authedFetch(path, {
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

async function apiGet(path) {
  const res = await authedFetch(path, { headers: { filter: "true" } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  const resp = data?.resp ?? data;
  if (resp?.error || resp?.ed_session_cold || resp?.ok === false) throw new Error("Données indisponibles");
  return resp;
}

/* ================= Data ================= */

const REPEAT_TABLES = new Set(["repeat_tasks", "repeat_events"]);

function taskItems(tables) {
  const items = [];
  for (const [table, rows] of Object.entries(tables || {})) {
    const isEvent = table.includes("events");
    const isRep = REPEAT_TABLES.has(table);
    for (const r of rows || []) {
      const due = isRep ? parseDay(r.next_date) : taskDay(r.remind_date) || parseDay(r.remind_date);
      const done = isRep ? !r.next_date : taskDone(r.is_done);
      if (done || !due) continue;
      items.push({
        kind: isEvent ? "event" : "task",
        title: r.title || "Sans titre",
        due,
        subjectId: r.subject_id,
        id: r.task_id,
      });
    }
  }
  return items;
}

function hwFields(devoir) {
  const title = devoir?.titre ?? devoir?.intitule ?? devoir?.devoir ??
    devoir?.aFaire?.devoir ?? devoir?.matiere?.aFaire?.devoir ?? devoir?.contenu ?? "Devoir";
  const subject = devoir?.matiere?.libelle ?? devoir?.matiere?.nom ?? devoir?.matiereEnseignement ?? (typeof devoir?.matiere === "string" ? devoir.matiere : null);
  const doneRaw = devoir?.fait ?? devoir?.effectue ?? devoir?.aFaire?.fait ?? devoir?.aFaire?.effectue ?? 0;
  return {
    title: typeof title === "string" ? title : String(title ?? "Devoir"),
    subject: typeof subject === "string" ? subject : subject != null ? String(subject) : null,
    done: [true, 1, "1", "true"].includes(doneRaw),
  };
}

function homeworkItems(resp) {
  const byDate = resp?.data && typeof resp.data === "object" ? resp.data : {};
  const items = [];
  for (const [date, list] of Object.entries(byDate)) {
    if (!Array.isArray(list) || !parseDay(date)) continue;
    for (const d of list) {
      const f = hwFields(d);
      items.push({ ...f, due: parseDay(date) });
    }
  }
  return items;
}

async function loadDashboard() {
  const [tasksRes, subjectsRes, marksRes, hwRes] = await Promise.allSettled([
    api("/api/tasks/list", { today: todayKey(), tables: ["tasks", "events", "repeat_tasks", "repeat_events"] }),
    api("/api/subjects/list", { all_chapters: true }),
    apiGet("/api/ed/marks"),
    apiGet("/api/ed/homeworks"),
  ]);

  // ---- Tasks ----
  const tables = tasksRes.status === "fulfilled" ? tasksRes.value?.tables : {};
  const items = taskItems(tables);
  const tKey = todayKey();
  const late = items.filter((i) => i.due < tKey);
  const today = items.filter((i) => i.due === tKey);

  // ---- Subjects & upcoming tests ----
  const subjectRows = subjectsRes.status === "fulfilled" ? (subjectsRes.value?.subjects || []) : [];
  const chapters = subjectsRes.status === "fulfilled" ? (subjectsRes.value?.chapters || []) : [];
  const subjectName = new Map(subjectRows.map((s) => [String(s.subject_id), s.subject_name || `Matière ${s.subject_id}`]));
  for (const i of items) i.subject = subjectName.get(String(i.subjectId)) || null;

  const tests = chapters
    .map((c) => ({ ...c, due: parseDay(c.tests_date) }))
    .filter((c) => c.due && c.due >= tKey)
    .sort((a, b) => a.due.localeCompare(b.due));

  // ---- Marks ----
  const marks = marksRes.status === "fulfilled" ? (marksRes.value?.marks || []) : [];
  // is_new is never reset server-side: scope "new" to detections from the
  // last 14 days so the counter doesn't grow forever.
  const cutoff = addDaysKey(todayKey(), -14);
  const markDay = (m) => parseDay(m.date_saisie) || parseDay(m.date) || "";
  const newMarks = marks
    .filter((m) => [true, 1, "1", "true"].includes(m.is_new) && markDay(m) >= cutoff)
    .sort((a, b) => String(b.date_saisie || b.date || "").localeCompare(String(a.date_saisie || a.date || "")));

  // ---- Homeworks ED ----
  const hwAll = hwRes.status === "fulfilled" ? homeworkItems(hwRes.value) : null;
  const hwOpen = (hwAll || []).filter((h) => !h.done);

  return { tasksFailed: tasksRes.status === "rejected", subjectsFailed: subjectsRes.status === "rejected", items, late, today, subjectRows, chapters, subjectName, tests, marks, newMarks, hwAll, hwOpen, hwFailed: hwRes.status === "rejected", marksFailed: marksRes.status === "rejected" };
}

/* ================= Rendering ================= */

function setKpi(id, val, barPct) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
  requestAnimationFrame(() => {
    const b = document.getElementById(`${id}Bar`);
    if (b) b.style.width = `${Math.min(100, Math.max(0, barPct))}%`;
  });
}

function renderKPIs(d) {
  const remaining = d.items.length;
  setKpi("kpiTasks", remaining, Math.min(100, remaining * 6));
  setKpi("kpiLate", d.late.length, Math.min(100, d.late.length * 20));
  setKpi("kpiToday", d.today.length, Math.min(100, d.today.length * 20));
  if (d.tasksFailed) for (const key of ["kpiTasks","kpiLate","kpiToday"]) setKpi(key, "–", 0);
  setKpi("kpiHw", d.hwAll === null ? "–" : d.hwOpen.length, Math.min(100, d.hwOpen.length * 8));
  setKpi("kpiNotes", d.marksFailed ? "–" : d.newMarks.length, Math.min(100, d.newMarks.length * 25));
}

function renderAlert(d) {
  const el = document.getElementById("workAlert");
  if (!el) return;
  const tKey = todayKey();
  const next3 = d.items.filter((i) => i.due >= tKey && i.due <= addDaysKey(tKey, 3)).length
    + d.hwOpen.filter((h) => h.due >= tKey && h.due <= addDaysKey(tKey, 3)).length
    + d.tests.filter((c) => c.due <= addDaysKey(tKey, 3)).length;
  if (d.late.length) {
    el.hidden = false;
    el.classList.add("is-bad");
    document.getElementById("workAlertTitle").textContent = `${d.late.length} tâche${d.late.length > 1 ? "s" : ""} en retard`;
    document.getElementById("workAlertText").textContent =
      `La plus ancienne date du ${fmtDay(d.late.map((i) => i.due).sort()[0])}. Commencez par celle-ci.`;
  } else if (next3 >= 8) {
    el.hidden = false;
    el.classList.remove("is-bad");
    document.getElementById("workAlertTitle").textContent = "Semaine chargée";
    document.getElementById("workAlertText").textContent =
      `${next3} échéances dans les 3 prochains jours — pensez à étaler votre travail.`;
  } else {
    el.hidden = true;
  }
}

function addDaysKey(key, n) {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

function renderSmartSub(d) {
  if (!d) return;
  if (d.tasksFailed || d.subjectsFailed) {
    smartSub.textContent = "Certaines données sont indisponibles. Actualisez pour réessayer.";
    return;
  }
  const parts = [];
  if (d.late.length) parts.push(`${d.late.length} tâche${d.late.length > 1 ? "s" : ""} en retard`);
  if (d.today.length) parts.push(`${d.today.length} pour aujourd’hui`);
  const nextTest = d.tests[0];
  if (nextTest) {
    const sname = d.subjectName.get(String(nextTest.subject_id)) || "";
    parts.push(`prochain contrôle${sname ? ` de ${sname}` : ""} le ${relDay(nextTest.due).toLowerCase()}`);
  }
  if (d.newMarks.length) parts.push(`${d.newMarks.length} nouvelle${d.newMarks.length > 1 ? "s" : ""} note${d.newMarks.length > 1 ? "s" : ""}`);
  if (!d.late.length && !d.today.length && d.items.length) parts.unshift(`${d.items.length} à venir`);
  if (d.hwOpen.length) parts.push(`${d.hwOpen.length} devoir${d.hwOpen.length > 1 ? "s" : ""} à faire`);
  const summary = parts.join(" · ");
  smartSub.textContent = summary ? summary[0].toUpperCase() + summary.slice(1)
    : d.hwFailed || d.marksFailed ? "Synchronisation ÉcoleDirecte indisponible."
    : "Aucune échéance en vue. Profitez de cette pause !";
}

function renderWeek(d) {
  const wrap = document.getElementById("weekBars");
  const hint = document.getElementById("weekHint");
  const tKey = todayKey();
  const counts = Array(7).fill(0);
  const bump = (key) => {
    const diff = Math.round((new Date(`${key}T12:00:00`) - new Date(`${tKey}T12:00:00`)) / DAY);
    if (diff >= 0 && diff < 7) counts[diff]++;
  };
  d.items.forEach((i) => bump(i.due));
  d.hwOpen.forEach((h) => bump(h.due));
  d.tests.forEach((c) => bump(c.due));
  const max = Math.max(...counts, 1);
  const names = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];
  wrap.innerHTML = counts.map((n, i) => {
    const key = addDaysKey(tKey, i);
    const dte = new Date(`${key}T12:00:00`);
    const cls = [i === 0 ? "is-today" : "", i < 0 ? "is-past" : ""].join(" ");
    const h = n ? Math.max(8, Math.round((n / max) * 78)) : 4;
    return `<div class="week-col ${cls}">
      <div class="week-bar-wrap"><div class="week-bar" style="height:${h}px"></div>${n ? `<span class="week-count">${n}</span>` : ""}</div>
      <span class="week-day">${names[dte.getDay()]}</span>
    </div>`;
  }).join("");
  hint.textContent = `${counts.reduce((a, b) => a + b, 0)} échéances sur 7 jours`;
}

const TAG = { task: "Tâche", event: "Événement", hw: "Devoir", test: "Contrôle" };

function deadlineRow(item) {
  const key = item.due;
  const cls = key === todayKey() ? "is-today" : key < todayKey() ? "is-late" : "";
  const dte = new Date(`${key}T12:00:00`);
  const sub = [item.subject, item.detail].filter(Boolean).join(" · ");
  return `<li>
    <span class="dl-date ${cls}"><b>${dte.getDate()}</b><small>${dte.toLocaleDateString("fr-FR", { month: "short" })}</small></span>
    <span class="dl-body"><span class="dl-title">${esc(item.title)}</span>${sub ? `<span class="dl-sub">${esc(sub)}</span>` : ""}</span>
    <span class="dl-tag t-${item.kind}">${TAG[item.kind] || item.kind}</span>
  </li>`;
}

function renderDeadlines(d) {
  const list = document.getElementById("deadlineList");
  const merged = [
    ...d.items.map((i) => ({ kind: i.kind, title: i.title, due: i.due, subject: i.subject })),
    ...d.hwOpen.map((h) => ({ kind: "hw", title: h.title, due: h.due, subject: h.subject })),
    ...d.tests.slice(0, 30).map((c) => ({
      kind: "test",
      title: c.lesson_name || "Contrôle",
      due: c.due,
      subject: d.subjectName.get(String(c.subject_id)) || null,
      detail: c.tests_date ? `prévu le ${String(c.tests_date).slice(0, 10)}` : null,
    })),
  ].sort((a, b) => a.due.localeCompare(b.due));
  list.innerHTML = merged.length
    ? merged.slice(0, 8).map(deadlineRow).join("")
    : `<li class="dl-empty">Aucune échéance à venir — espace respirable.</li>`;
}

function renderMarks(d) {
  const el = document.getElementById("newMarks");
  if (d.marksFailed) {
    el.innerHTML = `<li class="dl-empty">Notes indisponibles pour le moment.</li>`;
    return;
  }
  if (!d.newMarks.length) {
    el.innerHTML = `<li class="dl-empty">Aucune nouvelle note — vous êtes à jour.</li>`;
    return;
  }
  el.innerHTML = d.newMarks.slice(0, 6).map((m) => {
    const mark = String(m.note ?? "").trim().replace(",", ".");
    const scale = Number(String(m.note_sur).replace(",", "."));
    const ratio = mark && Number.isFinite(Number(mark)) && scale > 0 ? Number(mark) / scale : null;
    const pct20 = ratio !== null ? (ratio * 20) : null;
    const cls = pct20 === null ? "" : pct20 >= 14 ? "" : pct20 >= 10 ? "is-mid" : "is-low";
    const val = m.note_sur ? `${m.note}/${m.note_sur}` : `${m.note}`;
    return `<li>
      <span class="mark-note ${cls}">${esc(val)}<small>${pct20 !== null ? `≈ ${pct20.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}/20` : ""}</small></span>
      <span class="dl-body">
        <span class="dl-title">${esc(m.titre || m.matiere || "Note")}</span>
        <span class="dl-sub">${esc([m.matiere, PERIOD_LABELS[m.periode] || m.periode, m.date].filter(Boolean).join(" · "))}</span>
      </span>
      <span class="dl-tag t-note">Nouveau</span>
    </li>`;
  }).join("");
}

function renderHomeworks(d) {
  const el = document.getElementById("hwList");
  const hint = document.getElementById("hwHint");
  if (d.hwFailed || d.hwAll === null) {
    el.innerHTML = `<li class="dl-empty">Devoirs ED indisponibles (connexion ÉcoleDirecte ?).</li>`;
    hint.textContent = "";
    return;
  }
  const open = d.hwOpen.slice().sort((a, b) => a.due.localeCompare(b.due));
  hint.textContent = `${open.length} à faire`;
  if (!open.length) {
    el.innerHTML = `<li class="dl-empty">Tous les devoirs sont faits — bravo.</li>`;
    return;
  }
  el.innerHTML = open.slice(0, 6).map((h) => `<li class="hw-item">
    <span class="hw-check">${uiIcon("square", 11)}</span>
    <span class="dl-body">
      <span class="dl-title">${esc(h.title)}</span>
      <span class="dl-sub">${esc([h.subject, relDay(h.due)].filter(Boolean).join(" · "))}</span>
    </span>
    <span class="dl-tag t-hw">${esc(h.due.slice(5))}</span>
  </li>`).join("");
}

function renderTests(d) {
  const el = document.getElementById("testList");
  if (d.subjectsFailed) { el.innerHTML = '<li class="dl-empty">Contrôles indisponibles.</li>'; return; }
  if (!d.tests.length) {
    el.innerHTML = `<li class="dl-empty">Aucun contrôle planifié pour le moment.</li>`;
    return;
  }
  el.innerHTML = d.tests.slice(0, 6).map((c) => {
    const sname = d.subjectName.get(String(c.subject_id)) || "Matière";
    const when = relDay(c.due);
    return `<li>
      <span class="dl-body">
        <span class="dl-title">${esc(c.lesson_name || "Contrôle")}</span>
        <span class="dl-sub">${esc(sname)} · ${esc(when)}</span>
      </span>
      <span class="dl-tag t-test">Test</span>
    </li>`;
  }).join("");
}

/* ================= Boot ================= */

function formatTime(date) {
  return date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function updateClock() {
  const now = new Date();
  if (syncLabel) syncLabel.textContent = formatTime(now);
  if (clockLabel) clockLabel.textContent = formatTime(now);
  if (dateLabel) {
    dateLabel.textContent = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  }
}

async function setUserName() {
  // « Bonjour, <prénom> » — le pseudo n'est plus affiché ; sans prénom
  // enregistré, le message garde son « vous » par défaut.
  try {
    const res = await authedFetch("/api/settings/account", { headers: { filter: "true" } });
    const data = await res.json().catch(() => ({}));
    const firstName = String((data?.resp ?? data)?.profile?.first_name || "").trim();
    if (userNameEl && firstName) userNameEl.textContent = firstName;
  } catch { /* profil indisponible — « vous » reste affiché */ }
}

function bootHome() {
  updateClock();
  void setUserName();
}

let version = 0;
async function refreshData() {
  const request = ++version;
  try {
    const d = await loadDashboard();
    if (request !== version) return;
    renderKPIs(d);
    renderAlert(d);
    renderSmartSub(d);
    renderWeek(d);
    renderDeadlines(d);
    renderMarks(d);
    renderHomeworks(d);
    renderTests(d);
  } catch (e) {
    smartSub.textContent = "Impossible de charger vos données pour le moment.";
  }
}

document.addEventListener("DOMContentLoaded", () => {
  landscape(document.getElementById("dashboardSky"), { compact: true });
  bootHome();
  refreshData();
});
window.addEventListener("site-navbar:refresh", (event) => {
  bootHome();
  const done = refreshData();
  event.detail?.waitUntil?.(done);
});

setInterval(updateClock, 15000);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) updateClock();
});
