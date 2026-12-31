import { taskDay, taskDone } from "/lib/task-dates.mjs";
import { PERIOD_ORDER, PERIOD_LABELS, buildIndex, computeAverages, currentPeriod } from "/lib/grades.mjs";
import { authedFetch } from "/lib/auth.js";
import { formatGradeScore } from "/lib/grade-format.mjs";

// Parent space is deliberately read-only. All values below come from the
// sanitized mirrors exposed by main-client-worker; ED credentials never reach
// this page.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (id) => document.getElementById(id);
const REPEAT_TABLES = new Set(["repeat_tasks", "repeat_events"]);
const DAY_NAMES = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

async function api(path, payload = {}) {
  const res = await authedFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  const out = data?.resp ?? data;
  if (out?.error) throw new Error(out.error);
  return out;
}
async function apiGet(path, headers = {}) {
  const res = await authedFetch(path, { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  const out = data?.resp ?? data;
  if (out?.error || out?.ok === false) throw new Error(out?.error || "Données indisponibles");
  return out;
}
function todayKey() { const d = new Date(); return dateKey(d); }
function dateKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function dateFromKey(key) { const [y, m, d] = String(key).slice(0, 10).split("-").map(Number); const out = new Date(y, (m || 1) - 1, d || 1); return Number.isNaN(out.getTime()) ? null : out; }
function addDays(d, count) { const out = new Date(d); out.setDate(out.getDate() + count); return out; }
function fmtDate(value, long = false) { const d = value instanceof Date ? value : dateFromKey(value); return d ? new Intl.DateTimeFormat("fr-FR", long ? { weekday: "long", day: "numeric", month: "long" } : { day: "2-digit", month: "2-digit", year: "numeric" }).format(d) : "—"; }
function fmtDay(value) { const d = dateFromKey(value); return d ? new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short" }).format(d) : "—"; }
function fmtDur(min) { const m = Math.round(Number(min) || 0); if (m <= 0) return "0 min"; const h = Math.floor(m / 60), r = m % 60; return h ? `${h}h${r ? String(r).padStart(2, "0") : ""}` : `${r} min`; }
function timeToMinutes(value) { const m = String(value || "").match(/(\d{1,2})[:h](\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; }
function subjectOf(c) { return c?.matiereEnseignee || c?.subject || c?.matiere || c?.libelle || "Cours"; }
function courseRows(data) { return Array.isArray(data?.coursesNext3Months) ? data.coursesNext3Months : []; }
function courseKey(c) { return String(c?.date || "").slice(0, 10); }
function coursesOn(data, key) { return courseRows(data).filter((c) => courseKey(c) === key).sort((a, b) => (timeToMinutes(a.horaireDebut) ?? 9999) - (timeToMinutes(b.horaireDebut) ?? 9999)); }
function courseHours(rows) { return rows.reduce((sum, row) => { const start = timeToMinutes(row.horaireDebut), end = timeToMinutes(row.horaireFin); return Number.isFinite(start) && Number.isFinite(end) && end >= start ? sum + (end - start) / 60 : sum; }, 0); }
function timeLabel(value) { return String(value || "—").replace(/^0(\d:)/, "$1"); }

/* ---------------- Tasks ---------------- */
function parseSteps(raw) { if (!raw) return []; try { const a = typeof raw === "string" ? JSON.parse(raw) : raw; return Array.isArray(a) ? a : []; } catch { return []; } }
function collectTasks(tables) {
  const rows = [];
  for (const [table, list] of Object.entries(tables || {})) {
    const repeat = REPEAT_TABLES.has(table), event = table.includes("events");
    for (const r of list || []) {
      const due = repeat ? String(r.next_date || "").slice(0, 10) : (taskDay(r.remind_date) || String(r.remind_date || "").slice(0, 10));
      if (!/^\d{4}-\d\d-\d\d$/.test(due)) continue;
      rows.push({ title: r.title || "Sans titre", due, done: repeat ? !r.next_date : taskDone(r.is_done), subjectId: r.subject_id, kind: event ? "Événement" : "Tâche", duration: (Number(r.duration) || 0) + parseSteps(r.steps).reduce((sum, step) => sum + (Number(step?.m) || 0), 0) });
    }
  }
  return rows;
}
function taskHTML(row, name) { return `<div class="task-row ${row.done ? "done" : ""}"><span class="task-dot ${row.done ? "done" : "open"}"></span><div class="task-main"><div class="task-title">${esc(row.title)}</div><div class="task-sub"><span>${esc(row.kind)}</span>${name ? `<span>${esc(name)}</span>` : ""}<span>${esc(fmtDate(row.due))}</span></div></div><span class="task-dur">${row.duration ? esc(fmtDur(row.duration)) : "—"}</span></div>`; }
async function loadTasks() {
  const [tasksResult, subjectsResult] = await Promise.allSettled([api("/api/tasks/list", { today: todayKey(), tables: ["tasks", "events", "repeat_tasks", "repeat_events"] }), api("/api/subjects/list", {})]);
  if (tasksResult.status !== "fulfilled" || !tasksResult.value?.tables) throw new Error("tasks_unavailable");
  const subjects = subjectsResult.status === "fulfilled" ? subjectsResult.value?.subjects || [] : [];
  const names = new Map(subjects.map((s) => [String(s.subject_id), s.subject_name || ""]));
  const items = collectTasks(tasksResult.value.tables), open = items.filter((r) => !r.done), today = open.filter((r) => r.due <= todayKey()).sort((a, b) => a.due.localeCompare(b.due));
  $("kpiToday").textContent = String(today.length); $("kpiRemaining").textContent = fmtDur(open.reduce((sum, r) => sum + r.duration, 0));
  $("todayList").innerHTML = today.length ? today.slice(0, 8).map((r) => taskHTML(r, names.get(String(r.subjectId)))).join("") : `<p class="p-empty">Aucune tâche urgente aujourd'hui.</p>`;
}

/* ---------------- Planning ---------------- */
let timetable = null; let planningOffset = 0;
function changeHTML(row, modified = false) { const title = subjectOf(row?.after || row); const time = [row?.horaireDebut, row?.horaireFin].filter(Boolean).join("–"); const details = modified ? "Horaire ou informations modifiés" : `${fmtDay(row?.date)}${time ? ` · ${time}` : ""}`; return `<div class="change-row"><span class="change-mark ${modified ? "modified" : "cancelled"}">${modified ? "↗" : "×"}</span><div><strong>${esc(title)}</strong><small>${esc(details)}</small></div></div>`; }
function renderDashboardPlanning() {
  const tomorrow = addDays(new Date(), 1), key = dateKey(tomorrow), rows = coursesOn(timetable, key), start = rows.map((r) => [timeToMinutes(r.horaireDebut), r.horaireDebut]).filter((r) => Number.isFinite(r[0])).sort((a, b) => a[0] - b[0])[0]?.[1], end = rows.map((r) => [timeToMinutes(r.horaireFin), r.horaireFin]).filter((r) => Number.isFinite(r[0])).sort((a, b) => b[0] - a[0])[0]?.[1];
  $("tomorrowStart").textContent = rows.length ? timeLabel(start) : "—"; $("tomorrowEnd").textContent = rows.length ? timeLabel(end) : "—"; $("tomorrowDate").textContent = fmtDate(tomorrow, true); $("tomorrowCourseCount").textContent = rows.length ? `${rows.length} cours` : "Aucun cours prévu"; $("tomorrowHours").textContent = rows.length ? `${courseHours(rows).toFixed(1).replace(".0", "")} h` : "0 h";
  const cancelled = Array.isArray(timetable?.cancelledNext3Months) ? timetable.cancelledNext3Months : [], modified = Array.isArray(timetable?.modifiedNext3Months) ? timetable.modifiedNext3Months : [], changes = [...cancelled.map((r) => ({ ...r, _modified: false })), ...modified.map((r) => ({ ...r, _modified: true }))].sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  $("changeCount").textContent = String(changes.length); $("parentChanges").innerHTML = changes.length ? changes.slice(0, 5).map((r) => changeHTML(r, r._modified)).join("") : `<p class="p-empty">Aucun cours annulé ou modifié sur les trois prochains mois.</p>`;
  $("parentCancelled").innerHTML = cancelled.length ? cancelled.map((r) => changeHTML(r)).join("") : `<p class="p-empty">Aucun cours annulé.</p>`; $("parentModified").innerHTML = modified.length ? modified.map((r) => changeHTML(r, true)).join("") : `<p class="p-empty">Aucun cours modifié.</p>`;
  const counts = new Map(); courseRows(timetable).forEach((r) => { const d = dateFromKey(courseKey(r)); if (d) counts.set(DAY_NAMES[d.getDay()], (counts.get(DAY_NAMES[d.getDay()]) || 0) + 1); });
  const busy = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); $("parentBusyDays").innerHTML = busy.length ? busy.map(([day, count], i) => `<div class="busy-row"><span class="busy-rank">${i + 1}</span><span>${esc(day[0].toUpperCase() + day.slice(1))}</span><b>${count} cours</b></div>`).join("") : `<p class="p-empty">Aucun planning synchronisé.</p>`;
}
function renderPlanning() {
  if (!timetable) return; const start = addDays(new Date(), planningOffset * 7), days = Array.from({ length: 7 }, (_, i) => addDays(start, i)); $("planningRange").textContent = `${fmtDate(days[0])} – ${fmtDate(days[6])}`;
  $("parentPlanning").innerHTML = days.map((d) => { const key = dateKey(d), rows = coursesOn(timetable, key); return `<article class="planning-day ${key === todayKey() ? "today" : ""}"><header><span>${esc(new Intl.DateTimeFormat("fr-FR", { weekday: "long" }).format(d))}</span><b>${d.getDate()} ${new Intl.DateTimeFormat("fr-FR", { month: "short" }).format(d)}</b></header><div class="day-courses">${rows.length ? rows.map((r) => `<div class="planning-course"><time>${esc(timeLabel(r.horaireDebut))}${r.horaireFin ? `–${esc(timeLabel(r.horaireFin))}` : ""}</time><span>${esc(subjectOf(r))}</span>${r.salle ? `<small>${esc(r.salle)}</small>` : ""}</div>`).join("") : `<span class="no-course">Pas de cours</span>`}</div></article>`; }).join("");
}
async function loadPlanning() { try { timetable = await apiGet("/api/ed/timetable", { filter: "true" }); if (!courseRows(timetable).length && !timetable.semaineA) throw new Error("timetable_unavailable"); renderDashboardPlanning(); renderPlanning(); } catch { $("parentPlanning").innerHTML = `<p class="p-empty">Le planning sera disponible après la prochaine synchronisation ÉcoleDirecte.</p>`; $("parentChanges").innerHTML = `<p class="p-empty">Planning ÉcoleDirecte indisponible pour le moment.</p>`; } }

/* ---------------- Notes ---------------- */
const fmtAvg = (v) => v == null ? "—" : Number(v).toFixed(2).replace(".", ",");
const tip = $("tip");
function showTip(e, html) { tip.innerHTML = html; tip.hidden = false; moveTip(e); }
function moveTip(e) { if (tip.hidden) return; const pad = 14, r = tip.getBoundingClientRect(); let x = e.clientX + pad, y = e.clientY + pad; if (x + r.width > innerWidth - 8) x = e.clientX - r.width - pad; if (y + r.height > innerHeight - 8) y = e.clientY - r.height - pad; tip.style.left = `${Math.max(8, x)}px`; tip.style.top = `${Math.max(8, y)}px`; }
function noteTipHTML(n, subject) { const g = formatGradeScore(n.note, n.noteSur || "20"); const rows = [["Matière", subject], ["Évaluation", n.titre || "—"], ["Note", `${g.score}${g.equivalent ? ` (${g.equivalent})` : ""}`], ["Coefficient", n.coefficient ?? "1"], ["Date", n.date ? fmtDate(n.date) : "—"], ["Moyenne de classe", n.moyenne ?? "—"], ["Source", n.manual ? "Saisie manuelle" : "ÉcoleDirecte"]]; return `<div class="tip-title">${esc(n.titre || "Note")}</div>${rows.map(([k, v]) => `<div class="tip-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}`; }
function renderNotes(index, averages, period) { const order = [...PERIOD_ORDER].sort((a, b) => (a === period ? -1 : b === period ? 1 : PERIOD_ORDER.indexOf(a) - PERIOD_ORDER.indexOf(b))); let html = "", current = null, count = 0; for (const p of order) { const avg = averages[p]; if (!avg?.notes) continue; if (p === period) { current = avg.moyenne; count = avg.notes; } html += `<div class="period-block"><div class="period-head"><span class="period-name">${esc(PERIOD_LABELS[p] || p)}</span><span class="period-avg">${fmtAvg(avg.moyenne)}<small> /20</small></span><span class="period-count">${avg.notes} note${avg.notes > 1 ? "s" : ""}</span></div><div class="subj-grid">`; for (const [subject, info] of Object.entries(avg.matieres || {}).sort((a, b) => a[0].localeCompare(b[0], "fr"))) { const notes = (index[p]?.[subject] || []).slice().sort((a, b) => String(b.date || b.dateSaisie || "").localeCompare(String(a.date || a.dateSaisie || ""))); html += `<div class="subj-card"><div class="subj-name">${esc(subject)}</div><div class="subj-avg">${fmtAvg(info.avg)}</div><div class="subj-meta">${info.counted}/${info.total} note${info.total > 1 ? "s" : ""}</div><div>${notes.map((n) => { const g = formatGradeScore(n.note, n.noteSur || "20"); return `<span class="note-chip${n.isNew ? " new" : ""}" data-tip data-note='${esc(JSON.stringify({ n, subject }))}'>${esc(`${g.score}${g.equivalent ? ` · ${g.equivalent}` : ""}`)}</span>`; }).join("")}</div></div>`; } html += `</div></div>`; } $("periodsWrap").innerHTML = html || `<p class="p-empty">Aucune note pour le moment.</p>`; $("kpiAvg").innerHTML = current == null ? "—" : `${fmtAvg(current)}<small> /20</small>`; $("kpiCount").textContent = String(count); }
function markDate(n) { return dateFromKey(n?.date || n?.dateSaisie || n?.date_saisie); }
function renderRecentMarks(marks) { const sorted = marks.slice().sort((a, b) => (markDate(b)?.getTime() || 0) - (markDate(a)?.getTime() || 0)); const recent = sorted.filter((n) => { const d = markDate(n); return d && (Date.now() - d.getTime()) < 14 * 86400000; }); const rows = (recent.length ? recent : sorted).slice(0, 5); $("newGradeCount").textContent = String(recent.length); $("notesNewKpi").textContent = String(recent.length); $("latestGrade").textContent = sorted[0] ? formatGradeScore(sorted[0].note, sorted[0].noteSur || "20").score : "—"; $("latestGradeMeta").textContent = sorted[0] ? `${subjectOf(sorted[0])} · ${fmtDate(sorted[0].date)}` : "Aucune note"; $("parentRecentGrades").innerHTML = rows.length ? rows.map((n) => { const g = formatGradeScore(n.note, n.noteSur || "20"); return `<div class="compact-row"><div><strong>${esc(n.titre || "Évaluation")}</strong><small>${esc(n.matiere || n.subject || "Matière")} · ${esc(fmtDate(n.date))}</small></div><b>${esc(g.score)}${g.equivalent ? `<small> · ${esc(g.equivalent)}</small>` : ""}</b></div>`; }).join("") : `<p class="p-empty">Aucune note synchronisée.</p>`; }
async function loadNotes() { const [gradesResult, marksResult] = await Promise.allSettled([apiGet("/api/ed/grades", { filter: "true" }), apiGet("/api/ed/marks")]); const grades = gradesResult.status === "fulfilled" ? gradesResult.value : null; const marks = marksResult.status === "fulfilled" ? marksResult.value?.marks || [] : []; if (!grades && !marks.length) throw new Error("notes_unavailable"); marks.forEach((n) => { const d = markDate(n); n.isNew = d && Date.now() - d.getTime() < 14 * 86400000; }); renderRecentMarks(marks); if (grades) { const index = buildIndex({ grades, marks }); renderNotes(index, computeAverages(index), currentPeriod(grades)); } else { $("periodsWrap").innerHTML = `<p class="p-empty">Les notes détaillées seront disponibles après synchronisation.</p>`; } if (gradesResult.status === "rejected" || marksResult.status === "rejected") $("notesStatus").textContent = "Certaines données ÉcoleDirecte sont indisponibles. Les dernières données enregistrées restent visibles."; }

/* ---------------- Tabs / boot ---------------- */
let loaded = false;
function setTab() { const requested = (location.hash || "#home").slice(1); const tabs = ["home", "timetable", "notes", "luma", "possibilites"]; const tab = tabs.includes(requested) ? requested : "home"; tabs.forEach((name) => { $(`tab-${name}`).hidden = name !== tab; }); document.querySelector(".p-hero").hidden = tab === "possibilites" || tab === "luma"; document.body.classList.toggle("parent-luma-view", tab === "luma"); document.querySelector(".parents").classList.toggle("parents-luma-view", tab === "luma"); }
async function boot() { $("dateLabel").textContent = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(new Date()); setTab(); if (loaded) return; loaded = true; $("syncStatus").textContent = `Lecture seule · actualisé à ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`; const results = await Promise.allSettled([loadTasks(), loadPlanning(), loadNotes()]); if (results.every((r) => r.status === "rejected")) $("heroSub").textContent = "Les données seront affichées après la prochaine synchronisation de l'appareil."; }
window.addEventListener("hashchange", setTab); $("planningPrev").addEventListener("click", () => { planningOffset = Math.max(0, planningOffset - 1); renderPlanning(); }); $("planningNext").addEventListener("click", () => { planningOffset = Math.min(11, planningOffset + 1); renderPlanning(); }); document.addEventListener("scroll", () => { tip.hidden = true; }, true); document.addEventListener("mouseover", (e) => { const el = e.target.closest?.("[data-tip]"); if (!el) return; try { const p = JSON.parse(el.dataset.note || "{}"); if (p.n) showTip(e, noteTipHTML(p.n, p.subject)); } catch {} }); document.addEventListener("mousemove", moveTip); document.addEventListener("mouseout", (e) => { if (!e.relatedTarget?.closest?.("[data-tip]")) tip.hidden = true; }); window.addEventListener("site-navbar:refresh", (e) => { e.detail?.waitUntil?.(boot().then(() => { loaded = false; return boot(); })); }); boot();
