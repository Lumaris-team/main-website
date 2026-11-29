// Espace parents — lecture seule.
// Tâches : /api/tasks/list + /api/subjects/list (durées en minutes).
// Notes  : /api/ed/grades (live ED) + /api/ed/marks (manuel + miroir cron).
import { authedFetch } from "/lib/auth.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (id) => document.getElementById(id);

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

async function apiGet(path, headers = {}) {
  const res = await authedFetch(path, { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data?.resp ?? data;
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function parseDay(v) {
  const s = String(v ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}
function fmtDate(d) {
  const m = String(d ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(d ?? "") || "—";
}
function fmtDur(min) {
  const m = Math.round(Number(min) || 0);
  if (m <= 0) return null;
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h && r) return `${h}h${String(r).padStart(2, "0")}`;
  if (h) return `${h}h`;
  return `${r} min`;
}

/* ================= Tasks ================= */

const REPEAT_TABLES = new Set(["repeat_tasks", "repeat_events"]);

function parseSteps(raw) {
  if (!raw) return [];
  try {
    const arr = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function stepsMinutes(steps) {
  return steps.reduce((a, s) => a + (Number(s?.m) || 0), 0);
}
function estMinutes(row) {
  return (Number(row?.duration) || 0) + stepsMinutes(parseSteps(row?.steps));
}

function collectTasks(tables) {
  const items = [];
  for (const [table, rows] of Object.entries(tables || {})) {
    const isEvent = table.includes("events");
    const isRep = REPEAT_TABLES.has(table);
    for (const r of rows || []) {
      const due = parseDay(isRep ? r.next_date : r.remind_date);
      const done = isRep ? !r.next_date : !!r.is_done;
      if (!due) continue;
      items.push({
        kind: isEvent ? "event" : "task",
        title: r.title || "Sans titre",
        due,
        done,
        subjectId: r.subject_id,
        est: estMinutes(r),
        steps: parseSteps(r.steps).length,
      });
    }
  }
  return items;
}

function taskRowHTML(t, subjectName) {
  const late = !t.done && t.due < todayKey();
  const dur = fmtDur(t.est);
  return `<div class="task-row ${t.done ? "done" : ""}">
    <span class="task-dot ${t.done ? "done" : "open"}"></span>
    <div class="task-main">
      <div class="task-title">${esc(t.title)}</div>
      <div class="task-sub">
        <span>${t.kind === "event" ? "Événement" : "Tâche"}</span>
        ${subjectName ? `<span>${esc(subjectName)}</span>` : ""}
        <span>${esc(fmtDate(t.due))}${late ? ' <span class="badge-late">en retard</span>' : ""}</span>
        ${t.steps ? `<span>${t.steps} sous-tâche${t.steps > 1 ? "s" : ""}</span>` : ""}
      </div>
    </div>
    <span class="task-dur ${dur ? "" : "none"}">${dur || "—"}</span>
  </div>`;
}

async function loadTasks() {
  const [tasksRes, subjectsRes] = await Promise.allSettled([
    api("/api/tasks/list", { tables: ["tasks", "events", "repeat_tasks", "repeat_events"] }),
    api("/api/subjects/list", {}),
  ]);
  const tables = tasksRes.status === "fulfilled" ? tasksRes.value?.tables : null;
  if (!tables) throw new Error("tasks_unavailable");
  const subjectRows = subjectsRes.status === "fulfilled" ? (subjectsRes.value?.subjects || []) : [];
  const subjectName = new Map(subjectRows.map((s) => [String(s.subject_id), s.subject_name || `Matière ${s.subject_id}`]));

  const items = collectTasks(tables);
  const tKey = todayKey();
  const open = items.filter((i) => !i.done);
  const done = items.filter((i) => i.done);
  const todayOpen = open.filter((i) => i.due <= tKey).sort((a, b) => a.due.localeCompare(b.due));
  const upcoming = open.filter((i) => i.due > tKey).sort((a, b) => a.due.localeCompare(b.due));
  const doneSorted = done.sort((a, b) => b.due.localeCompare(a.due)).slice(0, 40);

  $("kpiToday").textContent = String(todayOpen.length);
  $("kpiTodayTime").innerHTML = fmtDur(todayOpen.reduce((a, t) => a + t.est, 0)) || "0 min";
  $("kpiRemaining").innerHTML = fmtDur(open.reduce((a, t) => a + t.est, 0)) || "0 min";
  $("kpiDone").textContent = String(done.length);
  $("todayCount").textContent = `(${todayOpen.length})`;

  const name = (t) => subjectName.get(String(t.subjectId)) || null;
  $("todayList").innerHTML =
    todayOpen.length ? todayOpen.map((t) => taskRowHTML(t, name(t))).join("")
    : `<p class="p-empty">Rien à faire aujourd'hui${upcoming.length ? ` — ${upcoming.length} échéance${upcoming.length > 1 ? "s" : ""} à venir` : ""}.</p>`;
  $("doneList").innerHTML = doneSorted.length
    ? doneSorted.map((t) => taskRowHTML(t, name(t))).join("")
    : `<p class="p-empty">Aucune tâche terminée pour le moment.</p>`;
}

/* ================= Notes ================= */

const PERIOD_ORDER = ["trimestre1", "trimestre2", "trimestre3", "examen_blanc", "annee"];
const PERIOD_LABELS = {
  trimestre1: "Trimestre 1",
  trimestre2: "Trimestre 2",
  trimestre3: "Trimestre 3",
  examen_blanc: "Examen blanc",
  annee: "Année",
};
const CURRENT_PERIOD = (() => {
  const m = new Date().getMonth() + 1;
  return m <= 3 ? "trimestre1" : m <= 6 ? "trimestre2" : m <= 9 ? "trimestre3" : "annee";
})();

function truthy(v) {
  return v === true || v === 1 || ["1", "true", "oui"].includes(String(v ?? "").trim().toLowerCase());
}
function norm(v) { return String(v ?? "").trim(); }
function num(v) {
  const n = parseFloat(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
function normalizeNote(raw, manual = false) {
  const n = manual ? {
    note: raw.note, noteSur: raw.note_sur, coefficient: raw.coefficient,
    significatif: raw.non_significatif, max: raw.classe_max, min: raw.classe_min,
    moyenne: raw.classe_moyenne, titre: raw.titre, date: raw.date,
    dateSaisie: raw.date_saisie, commentaire: raw.commentaire, isNew: truthy(raw.is_new),
  } : { ...raw, isNew: false };
  return {
    ...n, manual,
    nonSig: truthy(n.significatif),
    valeur: num(n.note), sur: num(n.noteSur) ?? 20, coef: num(n.coefficient) ?? 1,
  };
}
function buildIndex(grades, marks) {
  const out = {};
  for (const p of PERIOD_ORDER) out[p] = {};
  if (grades && typeof grades === "object") {
    for (const p of PERIOD_ORDER) {
      const matieres = grades[p];
      if (!matieres || typeof matieres !== "object") continue;
      for (const [matiere, notes] of Object.entries(matieres)) {
        if (!Array.isArray(notes)) continue;
        for (const raw of notes) (out[p][matiere] ||= []).push(normalizeNote(raw));
      }
    }
  }
  for (const m of marks || []) {
    if (m.source === "ed") continue; // miroir cron — pas une note affichable en double
    const p = PERIOD_ORDER.includes(m.periode) ? m.periode : "annee";
    const matiere = norm(m.matiere) || "Sans matière";
    (out[p][matiere] ||= []).push(normalizeNote(m, true));
  }
  return out;
}
function computeAverages(index) {
  const result = {};
  for (const p of PERIOD_ORDER) {
    const matieres = index[p] || {};
    let generalSum = 0, generalCount = 0, noteCount = 0;
    const per = {};
    for (const [matiere, notes] of Object.entries(matieres)) {
      let sum = 0, coefSum = 0, counted = 0;
      for (const n of notes) {
        noteCount++;
        if (n.nonSig || n.valeur === null || n.sur <= 0) continue;
        sum += (n.valeur / n.sur) * 20 * n.coef;
        coefSum += n.coef; counted++;
      }
      const avg = coefSum > 0 ? sum / coefSum : null;
      per[matiere] = { avg, counted, total: notes.length };
      if (avg !== null) { generalSum += avg; generalCount++; }
    }
    result[p] = { matieres: per, moyenne: generalCount ? generalSum / generalCount : null, notes: noteCount };
  }
  return result;
}
const fmtAvg = (v) => v == null ? "—" : v.toFixed(2).replace(".", ",");
const note20 = (n) => n.valeur !== null && n.sur > 0 ? (n.valeur / n.sur) * 20 : null;

/* ---------- Tooltip ---------- */
const tip = $("tip");
function showTip(e, html) {
  tip.innerHTML = html; tip.hidden = false; moveTip(e);
}
function moveTip(e) {
  if (tip.hidden) return;
  const pad = 14, r = tip.getBoundingClientRect();
  let x = e.clientX + pad, y = e.clientY + pad;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - pad;
  if (y + r.height > innerHeight - 8) y = e.clientY - r.height - pad;
  tip.style.left = `${Math.max(8, x)}px`; tip.style.top = `${Math.max(8, y)}px`;
}
function hideTip() { tip.hidden = true; }
document.addEventListener("scroll", hideTip, true);

function noteTipHTML(n, matiere) {
  const n20v = note20(n);
  const rows = [
    ["Matière", matiere],
    ["Devoir", n.titre || "—"],
    ["Note", `${n.note ?? "?"}${n.noteSur ? ` / ${n.noteSur}` : ""}${n20v !== null ? ` (≈ ${n20v.toFixed(1).replace(".", ",")}/20)` : ""}`],
    ["Coefficient", n.coefficient ?? "1"],
    ["Significativité", n.nonSig ? "Non significative" : "Significative"],
    ["Moyenne de la classe", n.moyenne ?? "—"],
    ["Min / Max classe", `${n.min ?? "—"} / ${n.max ?? "—"}`],
    ["Date", n.date ? fmtDate(n.date) : "—"],
    ["Saisie", n.dateSaisie ? fmtDate(n.dateSaisie) : "—"],
    ...(n.commentaire ? [["Commentaire", n.commentaire]] : []),
    ["Source", n.manual ? "Saisie manuelle" : "ÉcoleDirecte"],
  ];
  return `<div class="tip-title">${esc(n.titre || "Note")}</div>` +
    rows.map(([k, v]) => `<div class="tip-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("") +
    `<div class="tip-src">${n.manual ? "saisie manuelle" : "école directe"}</div>`;
}

function noteChipHTML(n, matiere) {
  const v = note20(n);
  const cls = `note-chip${n.isNew ? " new" : ""}`;
  const label = `${n.note ?? "?"}${n.noteSur ? `/${n.noteSur}` : ""}${v !== null ? ` ≈${v.toFixed(1).replace(".", ",")}` : ""}`;
  return `<span class="${cls}" data-tip>${esc(label)}</span>`;
}

function renderNotes(index, averages) {
  const order = [...PERIOD_ORDER].sort((a, b) => (a === CURRENT_PERIOD ? -1 : b === CURRENT_PERIOD ? 1 : PERIOD_ORDER.indexOf(a) - PERIOD_ORDER.indexOf(b)));
  let html = "";
  let curSum = 0, curCount = 0, totalNotes = 0;
  for (const p of order) {
    const avg = averages[p];
    if (!avg || !avg.notes) continue;
    const matieres = Object.entries(index[p] || {});
    if (!matieres.length) continue;
    if (p === CURRENT_PERIOD) { curSum = avg.moyenne ?? 0; curCount = avg.notes; }
    totalNotes += avg.notes;
    html += `<div class="period-block">
      <div class="period-head">
        <span class="period-name">${PERIOD_LABELS[p]}</span>
        <span class="period-avg">${fmtAvg(avg.moyenne)}<small style="color:var(--mut)"> /20</small></span>
        <span class="period-count">${avg.notes} note${avg.notes > 1 ? "s" : ""}</span>
      </div>
      <div class="subj-grid">`;
    for (const [matiere, info] of Object.entries(avg.matieres).sort((a, b) => a[0].localeCompare(b[0], "fr"))) {
      const notes = (index[p][matiere] || []).slice().sort((a, b) => String(b.date || b.dateSaisie || "").localeCompare(String(a.date || a.dateSaisie || "")));
      html += `<div class="subj-card">
        <div class="subj-name" title="${esc(matiere)}">${esc(matiere)}</div>
        <div class="subj-avg" style="color:${info.avg === null ? "var(--mut)" : info.avg >= 14 ? "var(--ok)" : info.avg >= 10 ? "var(--warn)" : "var(--bad)"}">${fmtAvg(info.avg)}</div>
        <div class="subj-meta">${info.counted}/${info.total} note${info.total > 1 ? "s" : ""} comptée${info.counted > 1 ? "s" : ""}</div>
        <div>${notes.map((n) => {
          const chip = noteChipHTML(n, matiere);
          return chip.replace('data-tip>', `data-tip data-note='${esc(JSON.stringify({ n, matiere }))}'>`);
        }).join("")}</div>
      </div>`;
    }
    html += `</div></div>`;
  }
  if (!html) html = `<p class="p-empty">Aucune note pour le moment.</p>`;
  $("periodsWrap").innerHTML = html;

  $("kpiAvg").innerHTML = curCount ? `${fmtAvg(curSum)}<small> /20</small>` : "—";
  $("kpiCount").textContent = String(totalNotes);

  // Tooltips (délégation — les chips portent la note en data-note)
  $("periodsWrap").addEventListener("mouseover", (e) => {
    const el = e.target.closest("[data-tip]");
    if (!el) return;
    let payload = null;
    try { payload = JSON.parse(el.dataset.note || "null"); } catch { /* ignore */ }
    if (payload?.n) showTip(e, noteTipHTML(payload.n, payload.matiere));
  });
  $("periodsWrap").addEventListener("mousemove", moveTip);
  $("periodsWrap").addEventListener("mouseout", (e) => {
    if (!e.relatedTarget || !e.relatedTarget.closest?.("[data-tip]")) hideTip();
  });
}

async function loadNotes() {
  const [gradesRes, marksRes] = await Promise.allSettled([
    apiGet("/api/ed/grades", { filter: "true" }),
    apiGet("/api/ed/marks"),
  ]);
  const grades = gradesRes.status === "fulfilled" ? gradesRes.value : null;
  const marks = marksRes.status === "fulfilled" ? (marksRes.value?.marks || []) : [];
  if (!grades && marksRes.status === "rejected") throw new Error("notes_unavailable");
  const index = buildIndex(grades, marks);
  renderNotes(index, computeAverages(index));
}

/* ================= Boot ================= */

function setTab() {
  const hash = (location.hash || "#tasks").slice(1);
  const tab = hash === "notes" ? "notes" : "tasks";
  $("tab-tasks").hidden = tab !== "tasks";
  $("tab-notes").hidden = tab !== "notes";
  document.querySelectorAll(".p-tab").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  if (tab === "notes" && !notesLoaded) { notesLoaded = true; loadNotes().catch(() => { $("periodsWrap").innerHTML = `<p class="p-empty">Impossible de charger les notes.</p>`; }); }
}
let notesLoaded = false;

async function boot() {
  $("dateLabel").textContent = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  window.addEventListener("hashchange", setTab);
  setTab();
  loadTasks().catch(() => {
    $("todayList").innerHTML = `<p class="p-empty">Impossible de charger les tâches.</p>`;
    $("doneList").innerHTML = "";
  });
}
boot();
